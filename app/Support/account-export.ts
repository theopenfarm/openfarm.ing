import { db } from '@stacksjs/database'
import { HOLDING_KV_POLICY, kvRowBelongsToHolding } from './account-erasure/holding-kv'
import { holdingsOwnedOutright } from './farmer-ownership'
import { isConcealedDuress } from './security/duress'
import { opsKvRows, requireOperationalStore } from './sqlite-kv'
import { listDelegatedGrantsForEmail } from './team/access'

/**
 * Everything the account holds, for a GDPR Art. 15 / 20 export.
 *
 * It covers what deletion covers, read the same way: every row of every
 * table deletion touches on each holding the account owns outright, and
 * every operational record the erasure policy assigns to such a holding.
 * Nothing is capped or paged, and every read fails closed: an outage makes
 * the export fail rather than come back looking complete without the rows
 * it could not read.
 *
 * One thing is held back for a time: an alarm raised with the duress PIN in
 * the last three days (`isConcealedDuress`), with the records that name it.
 *
 * Secrets are left out twice over: namespaces that are key material by
 * design are not read at all (`EXPORT_EXCLUDED_NAMESPACES`), and
 * `redactPersonalSecrets` drops credential fields from everything else.
 */

/** Tables with a `farm_id`, exported whole for each holding. */
const HOLDING_TABLES = [
  'fields',
  'field_seasons',
  'drones',
  'herds',
  'herd_counts',
  'missions',
  'herd_moves',
  'farm_capabilities',
  'authorized_presences',
  'perimeter_zones',
  'security_permits',
  'security_sensors',
  'security_incidents',
  'confirmed_applications',
  'survey_evidence',
  'tree_offerings',
  'tree_updates',
  'tree_adoptions',
  'tree_shipments',
] as const

/**
 * Operational stores of a holding that the export leaves out, and why. Every
 * other store whose rows belong to a holding is exported.
 */
export const EXPORT_EXCLUDED_NAMESPACES: Readonly<Record<string, string>> = {
  'security:duress_pins': 'the duress PINs, kept secret so that an export made under coercion does not reveal them',
  'security_duress_pin_attempts': 'counters of wrong duress PINs, part of the same secret',
  'holding_receipt_keypair': 'the holding\'s signing key pair: key material, not personal data',
  'holding_detached_jws_key': 'a signing key: key material, not personal data',
  'platform_slsa_keypair': 'a signing key: key material, not personal data',
  'holding_sth_keypair': 'a signing key: key material, not personal data',
  'holding_secret_leases': 'secrets leased to devices',
  'holding_secret_reveal': 'one-time secret reveals',
  'holding_canary_tokens': 'decoy credentials whose value has to stay unknown to work',
  'holding_dpop_jti': 'replay nonces of signed requests, gone within minutes',
  'alerts:outbox': 'alerts on their way, each about an event that is in the export, and possibly a silent coercion alarm that must not show',
  'alerts:outcomes': 'markers that an alert was sent, kept so none is sent twice',
  'alerts:escalations': 'markers of which alerts are still waiting for an answer',
  'alerts:told': 'markers of which upkeep warnings the owner already got by email',
  'alerts:announced': 'markers of which incidents people were told of',
  'security_duress_pending': 'a silent coercion alarm on its way, which must not show',
  'alerts:streamed': 'markers of which standing alerts the live feed has shown',
  'holding_sse_ring': 'the last live events, each of which is also in the record it announced',
  'holding_sse_seq': 'a sequence counter',
}

/** The operational stores the export reads: the ones that hold a holding's own rows. */
export function exportedNamespaces(): string[] {
  return Object.entries(HOLDING_KV_POLICY)
    .filter(([namespace, policy]) => (policy.kind === 'key' || policy.kind === 'retain') && !Object.hasOwn(EXPORT_EXCLUDED_NAMESPACES, namespace))
    .map(([namespace]) => namespace)
    .sort()
}

function parse(valueJson: string): unknown {
  try {
    return JSON.parse(valueJson)
  }
  catch {
    return valueJson
  }
}

async function holdingExport(farmId: number): Promise<Record<string, unknown>> {
  const farm = await db.selectFrom('farms').selectAll().where('id', '=', farmId).executeTakeFirst()
  const tables: Record<string, unknown[]> = {}
  for (const table of HOLDING_TABLES)
    tables[table] = await db.selectFrom(table).selectAll().where('farm_id', '=', farmId).orderBy('id', 'asc').execute()

  // An export made under coercion must not show the alarm a duress PIN raised.
  const incidents = tables.security_incidents as Array<{ id: number, threat_kind?: unknown, created_at?: unknown }>
  const concealed = new Set(incidents.filter(incident => isConcealedDuress(incident)).map(incident => `incident:${incident.id}`))
  tables.security_incidents = incidents.filter(incident => !concealed.has(`incident:${incident.id}`))
  const withoutConcealed = (value: unknown): unknown => concealed.size > 0 && Array.isArray(value)
    ? value.filter(entry => !concealed.has(String((entry as { target?: unknown } | null)?.target)) && !/duress/i.test(JSON.stringify(entry)))
    : value

  const missionIds = (tables.missions as Array<{ id: number }>).map(row => Number(row.id))
  const fieldIds = (tables.fields as Array<{ id: number }>).map(row => Number(row.id))
  const byMissionOrField = async (table: 'detections' | 'treatment_maps') => {
    const rows = new Map<number, unknown>()
    for (const [column, ids] of [['mission_id', missionIds], ['field_id', fieldIds]] as const) {
      for (let i = 0; i < ids.length; i += 500) {
        for (const row of await db.selectFrom(table).selectAll().where(column, 'in', ids.slice(i, i + 500)).execute() as Array<{ id: number }>)
          rows.set(Number(row.id), row)
      }
    }
    return [...rows.entries()].sort(([a], [b]) => a - b).map(([, row]) => row)
  }
  tables.detections = await byMissionOrField('detections')
  tables.treatment_maps = await byMissionOrField('treatment_maps')
  tables.detection_photos = (await db.selectFrom('detection_photos').select(['id', 'detection_id', 'sha256', 'byte_length', 'created_at'])
    .where('farm_id', '=', farmId).orderBy('id', 'asc').execute())
    .map(photo => ({ ...photo, download: `/api/dashboard/detections/${photo.detection_id}/photo` }))

  tables.flight_tracks = (await db.selectFrom('flight_tracks').selectAll().where('farm_id', '=', farmId).orderBy('id', 'asc').execute())
    .map(track => ({ ...track, points: parse(String(track.points)), mob_points: track.mob_points ? parse(String(track.mob_points)) : null }))
  tables.flight_frames = (await db.selectFrom('flight_frames')
    .select(['id', 'mission_id', 'sequence', 'offset_seconds', 'latitude', 'longitude', 'altitude_m', 'heading_deg', 'sha256', 'byte_length', 'created_at'])
    .where('farm_id', '=', farmId).orderBy('id', 'asc').execute())
    .map(frame => ({ ...frame, download: `/api/flights/${frame.mission_id}/frames/${frame.sequence}` }))

  tables.farm_aerials = (await db.selectFrom('farm_aerials').select(['id', 'part', 'outcome', 'source', 'checked_at', 'sha256', 'byte_length'])
    .where('farm_id', '=', farmId).orderBy('id', 'asc').execute())
    .map(photo => ({ ...photo, download: photo.outcome === 'picture' ? `/api/aerials/${photo.id}` : null }))

  // The survey files themselves can run to megabytes each: the export lists
  // them with their digest and where to download each one.
  const evidenceIds = (tables.survey_evidence as Array<{ id: number }>).map(row => Number(row.id))
  const files: unknown[] = []
  for (let i = 0; i < evidenceIds.length; i += 500) {
    const rows = await db.selectFrom('survey_evidence_files').select(['id', 'evidence_id', 'relative_path', 'sha256', 'byte_length'])
      .where('evidence_id', 'in', evidenceIds.slice(i, i + 500)).orderBy('id', 'asc').execute()
    for (const row of rows)
      files.push({ ...row, download: `/api/agriculture/survey-evidence/${row.evidence_id}/files/${row.id}` })
  }
  tables.survey_evidence_files = files

  const operational: Record<string, unknown[]> = {}
  const farmKey = String(farmId)
  for (const namespace of exportedNamespaces()) {
    const policy = HOLDING_KV_POLICY[namespace]!
    const rows = opsKvRows(namespace).filter(row => kvRowBelongsToHolding(namespace, policy, row, farmKey))
    if (rows.length > 0)
      operational[namespace] = rows.map(row => ({ key: row.key, value: withoutConcealed(parse(row.valueJson)) }))
  }

  return { holding: farm ?? null, ...tables, operational }
}

export interface ExportSubject {
  id: number
  name: string
  email: string
  emailVerified: boolean
}

/** Every category of the account's data, unredacted: pass it through `buildFarmerGdprExport`. */
export async function collectAccountExport(subject: ExportSubject): Promise<Record<string, unknown>> {
  requireOperationalStore()
  const address = subject.email.trim().toLowerCase()
  const holdings = []
  for (const farmId of await holdingsOwnedOutright(subject.id))
    holdings.push(await holdingExport(farmId))

  // Records kept by address are this person's only once the address is verified.
  const byAddress = async (table: 'demo_requests' | 'subscribers' | 'newsletter_consents') =>
    subject.emailVerified && address ? await db.selectFrom(table).selectAll().where('email', '=', address).orderBy('id', 'asc').execute() : []

  return {
    profile: { id: subject.id, name: subject.name, email: subject.email, emailVerified: subject.emailVerified },
    visitRequests: await byAddress('demo_requests'),
    newsletter: { subscriptions: await byAddress('subscribers'), consents: await byAddress('newsletter_consents') },
    notificationPreferences: await db.selectFrom('notification_preferences').selectAll().where('user_id', '=', subject.id).execute(),
    mailPreferences: await db.selectFrom('account_preferences').selectAll().where('user_id', '=', subject.id).execute(),
    gdprRequests: await db.selectFrom('gdpr_requests').selectAll().where('subject_id', '=', subject.id).orderBy('id', 'asc').execute(),
    treeAdoptions: await db.selectFrom('tree_adoptions').selectAll().where('user_id', '=', subject.id).orderBy('id', 'asc').execute(),
    // Access other farmers gave this address to their holdings, once it is proven to be this person's.
    accessGrantedToYou: subject.emailVerified && address ? listDelegatedGrantsForEmail(address) : [],
    holdings,
  }
}
