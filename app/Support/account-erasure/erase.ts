import type { HoldingKvErasure } from './holding-kv'
import type { AccountErasurePlan, KeptCategory } from './plan'
import { disableTwoFactor, disableUser, revokeTwoFactorRecoveryCodes } from '@stacksjs/auth'
import { db, sqliteWriteOptions } from '@stacksjs/database'
import { eraseSubject } from '@stacksjs/orm'
import { eraseUserLiveActivities } from '../notifications/live-activity'
import { eraseUserPushDevices } from '../notifications/push'
import { closeHoldingStreamsForUser } from '../realtime/stream-hub'
import { anonymousResponseLog } from '../security/incident-record'
import { canonicalJson, incidentPurgeReceipt, sha256Hex } from '../security/privacy'
import { requireOperationalStore } from '../sqlite-kv'
import { eraseHoldingKv, restoreHoldingKv } from './holding-kv'
import { planAccountErasure, summarizeKept } from './plan'

/**
 * GDPR Art. 17 erasure of the signed-in account, end to end.
 *
 * Order matters, and each step is safe to repeat:
 *
 * 1. Operational records of the account's own holdings (API keys, webhooks,
 *    team grants, audit feed, device enrolments...), and the grants other
 *    farmers gave the person, in one transaction on the operational store.
 *    A failure here leaves the account intact, and a retry starts over. The
 *    store shares the database file but not the connection, so this cannot
 *    run inside step 2's transaction (it would wait on that write lock):
 *    the rows it touched are kept as they were, and put back if step 2
 *    fails, so a failed deletion never leaves a live account without its
 *    keys and grants.
 * 2. One database transaction for the rest: sign-in is disabled and every
 *    credential revoked, the holdings' rows are deleted or, where a law keeps
 *    a record, detached from the person, the visit requests made with the
 *    verified address go, and the framework's `eraseSubject` anonymizes the
 *    user row and writes the `gdpr_requests` ledger row. Either all of it is
 *    committed or none of it is.
 *
 * Only holdings the account owns outright are touched. A holding the person
 * manages through another farmer's grant is that farmer's.
 */

export interface ErasureSubject {
  id: number
  email: string
  emailVerified: boolean
}

export interface AccountErasureReceipt {
  version: 1
  regulation: 'GDPR Art. 17'
  erasedAt: string
  holdingsDeleted: number
  holdingsDetached: number
  /**
   * Rows erased, per table: deleted, or for a security incident that sits in
   * the hash chain of incidents the law keeps, purged of its content in place.
   */
  erased: Record<string, number>
  /** Records kept because a law requires it, detached from the account. */
  kept: Array<{ category: KeptCategory, count: number, retainUntil: string | null }>
  /** Operational records kept for the same reason, per store. */
  keptOperational: Record<string, number>
  accountAnonymized: boolean
  credentialsRevoked: boolean
  receiptSha256: string
}

/** Thrown when a step fails; nothing in the database step has been written. */
export class AccountErasureError extends Error {
  constructor(message: string, readonly step: 'operational' | 'database') {
    super(message)
    this.name = 'AccountErasureError'
  }
}

type Tally = Record<string, number>

function add(tally: Tally, table: string, n: number): void {
  if (n > 0)
    tally[table] = (tally[table] ?? 0) + n
}

async function ids(query: { execute: () => Promise<unknown[]> }): Promise<number[]> {
  return (await query.execute() as Array<{ id: unknown }>).map(row => Number(row.id))
}

async function deleteIds(table: string, rowIds: number[], tally: Tally): Promise<void> {
  for (let i = 0; i < rowIds.length; i += 500) {
    const chunk = rowIds.slice(i, i + 500)
    await db.deleteFrom(table).where('id', 'in', chunk).execute()
    add(tally, table, chunk.length)
  }
}

/** Rows of `table` that hang off any of these flights or fields. */
async function idsOn(table: 'detections' | 'treatment_maps', missionIds: number[], fieldIds: number[]): Promise<number[]> {
  const found = new Set<number>()
  for (const [column, values] of [['mission_id', missionIds], ['field_id', fieldIds]] as const) {
    for (let i = 0; i < values.length; i += 500) {
      for (const id of await ids(db.selectFrom(table).select(['id']).where(column, 'in', values.slice(i, i + 500))))
        found.add(id)
    }
  }
  return [...found].sort((a, b) => a - b)
}

/**
 * Each incident's prev_hash is the hash of the holding's incident before it,
 * so deleting incidents between the ones the law keeps would break the chain
 * `security:verify-chain` checks. These are purged in place instead, the way
 * the retention purge does it: their content goes, their hash stays as the
 * link, and a receipt over that hash records the purge. They no longer name
 * a field, since the fields they named are deleted.
 */
async function purgeIncidentsInPlace(incidentIds: number[], now: string): Promise<number> {
  let purged = 0
  for (let i = 0; i < incidentIds.length; i += 500) {
    const rows = await db.selectFrom('security_incidents').select(['id', 'farm_id', 'evidence_sha256', 'purged_at', 'field_id', 'zone_label', 'feedback_label', 'legal_hold_case_ref', 'legal_hold_by', 'response_log'])
      .where('id', 'in', incidentIds.slice(i, i + 500)).execute()
    for (const row of rows) {
      // What the farmer named or typed, and who acted, goes whether or not
      // the retention purge took the rest earlier.
      const log = anonymousResponseLog(row.response_log)
      const personal: Record<string, unknown> = { field_id: null, zone_label: '', feedback_label: '', legal_hold_case_ref: '', legal_hold_by: null, response_log: log }
      if (row.purged_at && Object.entries(personal).every(([column, value]) => (row as Record<string, unknown>)[column] === value))
        continue
      const values: Record<string, unknown> = { ...personal, updated_at: now }
      if (!row.purged_at) {
        values.fused_triggers = '[]'
        values.summary = 'Erased at the account holder\'s request under GDPR Art. 17.'
        values.purged_at = now
        values.purge_receipt_sha256 = incidentPurgeReceipt(String(row.evidence_sha256 ?? ''), 'gdpr.erasure_purged', Number(row.id), Number(row.farm_id), now)
      }
      await db.updateTable('security_incidents').set(values as any).where('id', '=', Number(row.id)).execute()
      purged++
    }
  }
  return purged
}

/**
 * A kept map's approval snapshot names the holding (the ISOXML task file
 * carries it), and its notes are the farmer's own words. Neither is part of
 * the plant protection record, so the name is replaced and the notes go,
 * like the holding's own name. The snapshot keeps its `revision`: the spray
 * journal matches applications to it by that stored value, and only a live
 * holding re-derives it from the content, when it uses the map.
 */
async function scrubKeptMaps(mapIds: number[], now: string): Promise<void> {
  for (let i = 0; i < mapIds.length; i += 500) {
    const rows = await db.selectFrom('treatment_maps').select(['id', 'approval_snapshot', 'notes']).where('id', 'in', mapIds.slice(i, i + 500)).execute()
    for (const row of rows) {
      const values: Record<string, unknown> = {}
      if (row.notes != null)
        values.notes = null
      if (typeof row.approval_snapshot === 'string' && row.approval_snapshot) {
        const snapshot = JSON.parse(row.approval_snapshot) as { prescription?: Record<string, unknown> }
        if (snapshot.prescription && 'farmName' in snapshot.prescription && snapshot.prescription.farmName !== '[erased]') {
          snapshot.prescription.farmName = '[erased]'
          values.approval_snapshot = JSON.stringify(snapshot)
        }
      }
      if (Object.keys(values).length === 0)
        continue
      await db.updateTable('treatment_maps').set({ ...values, updated_at: now } as any).where('id', '=', Number(row.id)).execute()
    }
  }
}

function inList(values: Set<number>): number[] {
  return values.size > 0 ? [...values] : [-1]
}

/**
 * Delete one holding's rows, keeping the records the plan keeps and the rows
 * they point at. Runs inside the caller's transaction. Safe to run again on a
 * detached holding, with that day's plan: `PurgeDetachedHoldings` does, so
 * records whose retention has ended go, and the holding once none are left.
 */
export async function eraseHolding(farmId: number, keptApplications: Set<number>, keptIncidents: Set<number>, now: string, tally: Tally): Promise<'deleted' | 'detached'> {
  const missionIds = await ids(db.selectFrom('missions').select(['id']).where('farm_id', '=', farmId))
  const fieldIds = await ids(db.selectFrom('fields').select(['id']).where('farm_id', '=', farmId))

  // What the kept records stand on: their maps, the flights behind the maps,
  // and the fields all of them name.
  const keptMaps = new Set<number>()
  const keptMissions = new Set<number>()
  const keptFields = new Set<number>()
  if (keptApplications.size > 0) {
    const applications = await db.selectFrom('confirmed_applications').select(['treatment_map_id', 'field_id'])
      .where('farm_id', '=', farmId).where('id', 'in', [...keptApplications]).execute()
    for (const row of applications) {
      if (row.treatment_map_id != null)
        keptMaps.add(Number(row.treatment_map_id))
      keptFields.add(Number(row.field_id))
    }
    const maps = await db.selectFrom('treatment_maps').select(['mission_id', 'field_id']).where('id', 'in', inList(keptMaps)).execute()
    for (const row of maps) {
      keptMissions.add(Number(row.mission_id))
      if (row.field_id != null)
        keptFields.add(Number(row.field_id))
    }
    const missions = await db.selectFrom('missions').select(['field_id']).where('id', 'in', inList(keptMissions)).execute()
    for (const row of missions)
      keptFields.add(Number(row.field_id))
  }
  if (keptIncidents.size > 0) {
    const incidents = await db.selectFrom('security_incidents').select(['field_id']).where('id', 'in', [...keptIncidents]).execute()
    for (const row of incidents) {
      if (row.field_id != null)
        keptFields.add(Number(row.field_id))
    }
  }

  // Children before parents, so no foreign key is left pointing at a deleted row.
  await eraseFarmPages(await ids(db.selectFrom('farm_profiles').select(['id']).where('farm_id', '=', farmId)), tally)
  const offerings = await ids(db.selectFrom('tree_offerings').select(['id']).where('farm_id', '=', farmId))
  for (let i = 0; i < offerings.length; i += 500)
    await deleteIds('tree_notes', await ids(db.selectFrom('tree_notes').select(['id']).where('tree_offering_id', 'in', offerings.slice(i, i + 500))), tally)
  for (const table of ['tree_shipments', 'tree_updates', 'tree_adoptions', 'tree_offerings'])
    await deleteIds(table, await ids(db.selectFrom(table).select(['id']).where('farm_id', '=', farmId)), tally)
  for (const table of ['farm_aerials', 'flight_frames', 'flight_tracks'])
    await deleteIds(table, await ids(db.selectFrom(table).select(['id']).where('farm_id', '=', farmId)), tally)
  await deleteIds('detection_photos', await ids(db.selectFrom('detection_photos').select(['id']).where('farm_id', '=', farmId)), tally)
  await deleteIds('detections', await idsOn('detections', missionIds, fieldIds), tally)
  await deleteIds('herd_moves', await ids(db.selectFrom('herd_moves').select(['id']).where('farm_id', '=', farmId)), tally)
  await deleteIds('herd_counts', await ids(db.selectFrom('herd_counts').select(['id']).where('farm_id', '=', farmId)), tally)
  await deleteIds('herds', await ids(db.selectFrom('herds').select(['id']).where('farm_id', '=', farmId)), tally)
  const evidenceIds = await ids(db.selectFrom('survey_evidence').select(['id']).where('farm_id', '=', farmId))
  if (evidenceIds.length > 0)
    await deleteIds('survey_evidence_files', await ids(db.selectFrom('survey_evidence_files').select(['id']).where('evidence_id', 'in', evidenceIds)), tally)
  await deleteIds('survey_evidence', evidenceIds, tally)
  await deleteIds('confirmed_applications', await ids(db.selectFrom('confirmed_applications').select(['id'])
    .where('farm_id', '=', farmId).where('id', 'not in', inList(keptApplications))), tally)
  await deleteIds('treatment_maps', (await idsOn('treatment_maps', missionIds, fieldIds)).filter(id => !keptMaps.has(id)), tally)
  if (keptMissions.size > 0)
    await db.updateTable('missions').set({ drone_id: null, updated_at: now }).where('id', 'in', [...keptMissions]).where('drone_id', 'is not', null).execute()
  await deleteIds('missions', missionIds.filter(id => !keptMissions.has(id)), tally)
  for (const table of ['farm_capabilities', 'authorized_presences', 'perimeter_zones', 'security_permits', 'security_sensors'])
    await deleteIds(table, await ids(db.selectFrom(table).select(['id']).where('farm_id', '=', farmId)), tally)
  const otherIncidents = await ids(db.selectFrom('security_incidents').select(['id'])
    .where('farm_id', '=', farmId).where('id', 'not in', inList(keptIncidents)))
  if (keptIncidents.size > 0)
    add(tally, 'security_incidents', await purgeIncidentsInPlace(otherIncidents, now))
  else
    await deleteIds('security_incidents', otherIncidents, tally)
  await deleteIds('field_seasons', await ids(db.selectFrom('field_seasons').select(['id']).where('farm_id', '=', farmId)), tally)
  await deleteIds('drones', await ids(db.selectFrom('drones').select(['id']).where('farm_id', '=', farmId)), tally)
  await deleteIds('fields', fieldIds.filter(id => !keptFields.has(id)), tally)

  if (keptApplications.size === 0 && keptIncidents.size === 0) {
    await deleteIds('farms', [farmId], tally)
    return 'deleted'
  }

  // Detached: no owner, no name or place, hidden everywhere. The kept records
  // and the fields they name stay as the law requires them.
  await scrubKeptMaps([...keptMaps], now)
  // A holding detached on an earlier day keeps the day it was hidden.
  if (keptFields.size > 0)
    await db.updateTable('fields').set({ deleted_at: now, updated_at: now }).where('id', 'in', [...keptFields]).where('deleted_at', 'is', null).execute()
  const farm = await db.selectFrom('farms').select(['user_id', 'name', 'slug', 'region', 'segment', 'deleted_at']).where('id', '=', farmId).executeTakeFirst()
  if (farm && (farm.user_id != null || farm.name !== '[erased]' || farm.slug !== `erased-${farmId}` || farm.region != null || farm.segment != null || !farm.deleted_at)) {
    await db.updateTable('farms').set({
      user_id: null,
      name: '[erased]',
      slug: `erased-${farmId}`,
      region: null,
      segment: null,
      deleted_at: farm.deleted_at || now,
      updated_at: now,
    }).where('id', '=', farmId).execute()
  }
  return 'detached'
}

/**
 * Work the queue still holds, or keeps because it failed, and errors recorded
 * along the way can carry the person's address. The rows are read back and
 * compared here: an address may contain the wildcards of a search.
 */
async function eraseQueuedMentions(address: string, tally: Tally): Promise<void> {
  const sources = { jobs: ['payload'], failed_jobs: ['payload', 'exception'], errors: ['message', 'stack', 'additional_info'] } as const
  for (const [table, columns] of Object.entries(sources)) {
    const found = new Set<number>()
    for (const column of columns) {
      const rows = await db.selectFrom(table).select(['id', column]).where(column, 'like', `%${address}%`).execute() as Record<string, unknown>[]
      for (const row of rows) {
        if (mentions(String(row[column] ?? ''), address))
          found.add(Number(row.id))
      }
    }
    await deleteIds(table, [...found], tally)
  }
}

/** Whether `text` names this very address, not one it is only a part of (`anna@hof.de` in `joanna@hof.de`). */
export function mentions(text: string, address: string): boolean {
  const lower = text.toLowerCase()
  for (let at = lower.indexOf(address); at >= 0; at = lower.indexOf(address, at + 1)) {
    if (!/[\w.+-]/.test(lower[at - 1] ?? '') && !/^(?:[\w-]|\.[a-z\d])/.test(lower.slice(at + address.length)))
      return true
  }
  return false
}

/** Rows of the account's own sign-in that `disableUser` and `eraseSubject` leave behind. */
/** The public page of a holding, with everything people put on it. */
async function eraseFarmPages(profileIds: number[], tally: Tally): Promise<void> {
  if (profileIds.length === 0)
    return
  await deleteVotes(await ids(db.selectFrom('farm_reviews').select(['id']).where('farm_profile_id', 'in', profileIds)), tally)
  for (const table of ['farm_reports', 'farm_claims', 'farm_reviews', 'farm_questions', 'farm_follows', 'farm_posts', 'farm_products', 'farm_photos', 'farm_page_days'])
    await deleteIds(table, await ids(db.selectFrom(table).select(['id']).where('farm_profile_id', 'in', profileIds)), tally)
  await deleteIds('farm_profiles', profileIds, tally)
}

async function deleteVotes(reviewIds: number[], tally: Tally): Promise<void> {
  if (reviewIds.length > 0)
    await deleteIds('farm_review_votes', await ids(db.selectFrom('farm_review_votes').select(['id']).where('farm_review_id', 'in', reviewIds)), tally)
}

/** What a person did on other farms' pages: whom they follow, what they wrote, asked, photographed, found helpful, claimed, reported and suggested. */
async function eraseCommunityRecords(userId: number, tally: Tally): Promise<void> {
  const reviewIds = await ids(db.selectFrom('farm_reviews').select(['id']).where('user_id', '=', userId))
  await deleteVotes(reviewIds, tally)
  if (reviewIds.length > 0)
    await deleteIds('farm_photos', await ids(db.selectFrom('farm_photos').select(['id']).where('farm_review_id', 'in', reviewIds)), tally)
  for (const table of ['farm_review_votes', 'farm_follows', 'farm_reviews', 'farm_questions', 'farm_claims'])
    await deleteIds(table, await ids(db.selectFrom(table).select(['id']).where('user_id', '=', userId)), tally)
  // A report stands without who made it, and so does a post by somebody who
  // helps run the farm, a listing somebody suggested and a decision by staff.
  for (const [table, column] of [['farm_reports', 'reporter_user_id'], ['farm_reports', 'handled_by'], ['demo_requests', 'handled_by'], ['farm_posts', 'author_user_id'], ['farm_profiles', 'suggested_by'], ['farm_claims', 'decided_by'], ['staff_invitations', 'invited_by'], ['staff_invitations', 'accepted_by']] as const)
    await db.unsafe(`UPDATE ${table} SET ${column} = NULL WHERE ${column} = ?`, [userId])
}

async function eraseSignInRecords(userId: number, tally: Tally): Promise<void> {
  const tokenIds = [...new Set([
    ...await ids(db.selectFrom('oauth_access_tokens').select(['id']).where('user_id', '=', userId)),
    ...await ids(db.selectFrom('oauth_access_tokens').select(['id']).where('tokenable_id', '=', userId).where('tokenable_type', '=', 'users')),
  ])]
  for (let i = 0; i < tokenIds.length; i += 500)
    await db.deleteFrom('oauth_refresh_tokens').where('access_token_id', 'in', tokenIds.slice(i, i + 500)).execute()
  await deleteIds('oauth_access_tokens', tokenIds, tally)
  await deleteIds('tree_notes', await ids(db.selectFrom('tree_notes').select(['id']).where('user_id', '=', userId)), tally)
  const ownAdoptionIds = await ids(db.selectFrom('tree_adoptions').select(['id']).where('user_id', '=', userId))
  if (ownAdoptionIds.length > 0) {
    await deleteIds('tree_shipments', await ids(db.selectFrom('tree_shipments').select(['id']).where('tree_adoption_id', 'in', ownAdoptionIds)), tally)
    await deleteIds('tree_adoptions', ownAdoptionIds, tally)
  }
  for (const table of ['auth_browser_sessions', 'remember_tokens', 'two_factor_challenges', 'two_factor_pending_secrets', 'two_factor_recovery_codes', 'passkeys', 'passkey_ceremonies', 'webauthn_challenges', 'email_verifications', 'oauth_flows', 'notifications', 'notification_preferences', 'notification_deliveries', 'user_roles', 'user_permissions']) {
    const present = await db.selectFrom(table).select(['user_id']).where('user_id', '=', userId).execute()
    if (present.length === 0)
      continue
    await db.deleteFrom(table).where('user_id', '=', userId).execute()
    add(tally, table, present.length)
  }
}

export function receiptDigest(receipt: Omit<AccountErasureReceipt, 'receiptSha256'>): string {
  return sha256Hex(canonicalJson(receipt))
}

export async function eraseAccount(subject: ErasureSubject, options: { now?: Date } = {}): Promise<AccountErasureReceipt> {
  const now = options.now ?? new Date()
  const nowIso = now.toISOString()
  const userId = subject.id
  const address = subject.email.trim().toLowerCase()

  // The plan is read first so the operational step knows which holdings are
  // the account's; the database step reads it again inside its transaction.
  let kv: HoldingKvErasure
  try {
    requireOperationalStore()
    const { holdings } = await planAccountErasure(userId, now)
    kv = eraseHoldingKv(holdings.map(h => h.farmId), userId, address, subject.emailVerified)
  }
  catch (err) {
    throw new AccountErasureError(err instanceof Error ? err.message : String(err), 'operational')
  }

  const erased: Tally = {}
  let plan: AccountErasurePlan
  let holdingsDeleted = 0
  let holdingsDetached = 0
  let accountAnonymized = false
  let credentialsRevoked = false
  try {
    await db.transaction(async () => {
      // Sign-in goes first: from here on no session, token, remember cookie,
      // reset link or two-factor challenge of this account works.
      await disableUser(userId)
      await disableTwoFactor(userId)
      await revokeTwoFactorRecoveryCodes(userId)
      await eraseSignInRecords(userId, erased)
      await eraseCommunityRecords(userId, erased)

      plan = await planAccountErasure(userId, now)
      for (const holding of plan.holdings) {
        const keptApplications = new Set(holding.kept.filter(k => k.category !== 'legal_hold_incidents').map(k => k.id))
        const keptIncidents = new Set(holding.kept.filter(k => k.category === 'legal_hold_incidents').map(k => k.id))
        const outcome = await eraseHolding(holding.farmId, keptApplications, keptIncidents, nowIso, erased)
        if (outcome === 'deleted')
          holdingsDeleted++
        else
          holdingsDetached++
      }

      // Idempotency receipts replay a write's response for up to an hour:
      // the account's own, and those its holdings' devices made.
      await deleteIds('operation_receipts', await ids(db.selectFrom('operation_receipts').select(['id']).where('owner_user_id', '=', userId)), erased)
      for (const holding of plan.holdings)
        await deleteIds('operation_receipts', await ids(db.selectFrom('operation_receipts').select(['id']).where('owner_farm_id', '=', holding.farmId)), erased)

      if (address)
        await eraseQueuedMentions(address, erased)

      // Visit requests are matched by address, so only a verified address
      // proves they are this person's.
      if (subject.emailVerified && address) {
        const visits = await ids(db.selectFrom('demo_requests').select(['id']).where('email', '=', address))
        await deleteIds('demo_requests', visits, erased)
        await deleteIds('staff_invitations', await ids(db.selectFrom('staff_invitations').select(['id']).where('email', '=', address)), erased)
      }

      const result = await eraseSubject(userId, { actor: 'self-service:account-page' })
      accountAnonymized = result.changes.some(change => change.model === 'User' && change.matched > 0)
      credentialsRevoked = result.credentialsRevoked
      for (const change of result.changes) {
        if (change.action === 'delete')
          add(erased, change.table, change.changed)
      }
    }, sqliteWriteOptions())
  }
  catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    try {
      restoreHoldingKv(kv)
    }
    catch (restoreErr) {
      throw new AccountErasureError(`${message}; restoring the operational records also failed: ${restoreErr instanceof Error ? restoreErr.message : String(restoreErr)}`, 'database')
    }
    throw new AccountErasureError(message, 'database')
  }

  closeHoldingStreamsForUser(userId)
  const erasedPushDevices = eraseUserPushDevices(userId)
  const erasedLiveTokens = eraseUserLiveActivities(userId)
  add(erased, 'operational:notifications:push_subs', erasedPushDevices)
  add(erased, 'operational:notifications:live_activity_tokens', erasedLiveTokens)

  for (const [namespace, n] of Object.entries(kv.deleted))
    add(erased, `operational:${namespace}`, n)
  add(erased, 'team_grants_ended', kv.grantsEnded)
  const body: Omit<AccountErasureReceipt, 'receiptSha256'> = {
    version: 1,
    regulation: 'GDPR Art. 17',
    erasedAt: nowIso,
    holdingsDeleted,
    holdingsDetached,
    erased: Object.fromEntries(Object.entries(erased).sort(([a], [b]) => a.localeCompare(b))),
    kept: summarizeKept(plan!),
    keptOperational: kv.retained,
    accountAnonymized,
    credentialsRevoked,
  }
  return { ...body, receiptSha256: receiptDigest(body) }
}
