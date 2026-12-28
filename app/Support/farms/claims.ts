import type { FarmProfileRecord } from './profiles'
import type { TransactionDb } from '../transaction'
import { createHmac, randomBytes, randomInt, randomUUID, timingSafeEqual } from 'node:crypto'
import { db, sqliteWriteOptions } from '@stacksjs/database'
import { fetchPublicUrl } from '@stacksjs/security'
import { HoldingLimitReached, insertHolding } from '../holding-create'
import { requireAppKeyMaterial } from '../security/key-material'
import { inTransaction } from '../transaction'
import { CLAIM_ROLES, cleanLine, cleanText, readPhone } from './fields'
import { canBeClaimed, profileFromRow, publicProfile } from './profiles'

/**
 * Claiming a listed farm: somebody says it is theirs and proves it, with a
 * code sent to the address on the listing, with a file on the website on the
 * listing, or to staff who look into it.
 *
 * The address and the website are the listing's, checked by staff against a
 * public source before it went online. Nothing the claimant types is proof.
 */

export const CLAIM_METHODS = ['email', 'website', 'review'] as const
export type ClaimMethod = typeof CLAIM_METHODS[number]
export type ClaimStatus = 'pending' | 'approved' | 'rejected' | 'withdrawn'

export const CLAIM_CODE_MINUTES = 30
export const MAX_CODE_ATTEMPTS = 5
/** Codes one listing's address is sent in a day, whoever asks: it belongs to somebody who may not have asked at all. */
export const MAX_CODES_PER_DAY = 3
export const CLAIM_FILE_PATH = '/.well-known/openfarm-claim.txt'

type Row = Record<string, unknown>

export interface FarmClaimRecord {
  id: number
  profileId: number
  userId: number
  targetFarmId: number | null
  method: ClaimMethod
  status: ClaimStatus
  websiteToken: string
  codeSent: boolean
  codeExpired: boolean
  attemptsLeft: number
  decisionNote: string
  createdAt: string
}

function claimFromRow(row: Row, now: Date): FarmClaimRecord {
  return {
    id: Number(row.id),
    profileId: Number(row.farm_profile_id),
    userId: Number(row.user_id),
    targetFarmId: row.target_farm_id == null ? null : Number(row.target_farm_id),
    method: CLAIM_METHODS.find(method => method === row.method) ?? 'review',
    status: (['approved', 'rejected', 'withdrawn'] as const).find(status => status === row.status) ?? 'pending',
    websiteToken: String(row.website_token ?? ''),
    codeSent: Boolean(row.code_hash),
    codeExpired: Boolean(row.code_expires_at) && Date.parse(String(row.code_expires_at)) <= now.getTime(),
    attemptsLeft: Math.max(0, MAX_CODE_ATTEMPTS - Number(row.code_attempts ?? 0)),
    decisionNote: String(row.decision_note ?? ''),
    createdAt: String(row.created_at ?? ''),
  }
}

/** `farm@example.de` as `f***@example.de`: enough to know which mailbox to look in, too little to write to it. */
export function maskedEmail(email: string): string {
  const at = email.lastIndexOf('@')
  return at > 0 ? `${email[0]}***${email.slice(at)}` : ''
}

/** The hosts a listing's website answers at, with and without `www.`. */
export function claimHosts(website: string): string[] {
  try {
    const { hostname, port } = new URL(website)
    if (port)
      return []
    return [hostname, hostname.startsWith('www.') ? hostname.slice(4) : `www.${hostname}`]
  }
  catch {
    return []
  }
}

/**
 * Websites where a farm has a page but not the site, so a file at the root of
 * one proves nothing about the farm, and mail to one reaches nobody.
 */
const SHARED_SITES = /(?:^|\.)(?:facebook|instagram|youtube|google|linkedin|tiktok|airbnb|booking|tripadvisor|linktr|wikipedia|openstreetmap)\.[a-z.]+$/i

export interface ClaimSubject {
  profile: FarmProfileRecord
  /** A holding nobody owns stands behind the listing, so approving it hands over records. */
  handsOverHolding: boolean
  /** The claimant runs this page already and only wants it verified. */
  own: boolean
}

/**
 * The ways this person can prove it. Staff can always look into it. Whoever
 * put the listing up chose its address and website, and a holding's records
 * are more than a page, so both of those are for staff only. On one's own page
 * the address is one's own too, and only the website says something.
 */
export function claimMethods(subject: ClaimSubject, userId: number): ClaimMethod[] {
  const { profile, handsOverHolding, own } = subject
  if (handsOverHolding || (!own && profile.suggestedBy === userId))
    return ['review']
  const hosts = claimHosts(profile.website)
  return [
    ...(profile.email && !own ? ['email' as const] : []),
    ...(hosts.length > 0 && !hosts.some(host => SHARED_SITES.test(host)) ? ['website' as const] : []),
    'review',
  ]
}

/** What stands behind a listing for this person, or null when it is not theirs to claim. */
export async function claimSubject(slug: unknown, ownFarmIds: readonly number[]): Promise<ClaimSubject | null> {
  const profile = await publicProfile(slug)
  if (!profile || profile.source === 'sample')
    return null
  if (profile.farmId && ownFarmIds.includes(profile.farmId))
    return profile.verifiedAt ? null : { profile, handsOverHolding: false, own: true }
  if (!canBeClaimed(profile))
    return null
  if (!profile.farmId)
    return { profile, handsOverHolding: false, own: false }
  const farm = await db.selectFrom('farms').select(['user_id']).where('id', '=', profile.farmId).where('deleted_at', 'is', null).executeTakeFirst()
  return farm && farm.user_id == null ? { profile, handsOverHolding: true, own: false } : null
}

export type ClaimRefusal = 'unclaimable' | 'method' | 'message' | 'phone' | 'holding' | 'too_many'

export interface ClaimInput {
  slug: unknown
  method: unknown
  role: unknown
  message: unknown
  phone: unknown
  /** One of the claimant's own holdings to connect, or nothing for a new one. */
  targetFarmId: number | null
}

/**
 * File a claim. An open one by the same person for the same farm is replaced,
 * which is also how a new code is asked for.
 */
export async function fileClaim(userId: number, ownFarmIds: readonly number[], input: ClaimInput, now = new Date()): Promise<{ ok: true, claim: FarmClaimRecord } | { ok: false, reason: ClaimRefusal }> {
  const subject = await claimSubject(input.slug, ownFarmIds)
  if (!subject)
    return { ok: false, reason: 'unclaimable' }
  const method = claimMethods(subject, userId).find(option => option === input.method)
  if (!method)
    return { ok: false, reason: 'method' }
  const message = cleanText(input.message, 1000)
  if (method === 'review' && message.length < 20)
    return { ok: false, reason: 'message' }
  const phone = readPhone(input.phone)
  if (phone === null)
    return { ok: false, reason: 'phone' }
  const target = subject.own ? subject.profile.farmId : subject.handsOverHolding ? null : input.targetFarmId
  if (target !== null && !subject.own && (!ownFarmIds.includes(target) || await db.selectFrom('farm_profiles').select(['id']).where('farm_id', '=', target).executeTakeFirst()))
    return { ok: false, reason: 'holding' }

  const at = now.toISOString()
  const profileId = subject.profile.id
  return inTransaction(async (trx) => {
    if (method === 'email') {
      const dayAgo = new Date(now.getTime() - 86_400_000).toISOString()
      const sent = await trx.selectFrom('farm_claims').select(['id']).where('farm_profile_id', '=', profileId).where('method', '=', 'email').where('created_at', '>', dayAgo).execute()
      if (sent.length >= MAX_CODES_PER_DAY)
        return { ok: false as const, reason: 'too_many' as const }
    }
    await trx.updateTable('farm_claims').set({ status: 'withdrawn', updated_at: at }).where('farm_profile_id', '=', profileId).where('user_id', '=', userId).where('status', '=', 'pending').execute()
    const row = await trx.insertInto('farm_claims').values({
      uuid: randomUUID(),
      farm_profile_id: profileId,
      user_id: userId,
      target_farm_id: target,
      method,
      status: 'pending',
      role: CLAIM_ROLES.find(role => role === input.role) ?? 'owner',
      message,
      phone,
      code_attempts: 0,
      website_token: method === 'website' ? `openfarm-claim-${randomBytes(18).toString('base64url')}` : null,
      created_at: at,
      updated_at: at,
    }).returningAll().executeTakeFirstOrThrow() as Row
    return { ok: true as const, claim: claimFromRow(row, now) }
  }, sqliteWriteOptions())
}

/** The person's latest claim on a listing. */
export async function claimOf(profileId: number, userId: number, now = new Date()): Promise<FarmClaimRecord | null> {
  const row = await db.selectFrom('farm_claims').selectAll().where('farm_profile_id', '=', profileId).where('user_id', '=', userId).orderBy('id', 'desc').limit(1).executeTakeFirst() as Row | undefined
  return row ? claimFromRow(row, now) : null
}

export async function withdrawClaim(claimId: number, userId: number, now = new Date()): Promise<boolean> {
  const row = await db.updateTable('farm_claims').set({ status: 'withdrawn', updated_at: now.toISOString() }).where('id', '=', claimId).where('user_id', '=', userId).where('status', '=', 'pending').returning(['id']).executeTakeFirst()
  return Boolean(row)
}

function codeDigest(claimId: number, code: string): string {
  return createHmac('sha256', requireAppKeyMaterial('openfarm.ing:farm-claim-code')).update(`${claimId}:${code}`).digest('hex')
}

/**
 * A code for an open email claim. The job that sends it calls this, so the
 * code itself is never stored, not in the queue either. A retry makes a new one.
 */
export async function issueClaimCode(claimId: number, now = new Date()): Promise<{ code: string, email: string, farmName: string, userId: number } | null> {
  const [row] = await db.unsafe<Row>(`SELECT c.user_id, p.* FROM farm_claims c JOIN farm_profiles p ON p.id = c.farm_profile_id WHERE c.id = ? AND c.status = 'pending' AND c.method = 'email'`, [claimId])
  if (!row)
    return null
  const profile = profileFromRow(row)
  if (!profile.email || !canBeClaimed(profile))
    return null
  const code = String(randomInt(0, 1_000_000)).padStart(6, '0')
  await db.updateTable('farm_claims').set({
    code_hash: codeDigest(claimId, code),
    code_expires_at: new Date(now.getTime() + CLAIM_CODE_MINUTES * 60_000).toISOString(),
    code_attempts: 0,
    updated_at: now.toISOString(),
  }).where('id', '=', claimId).where('status', '=', 'pending').execute()
  return { code, email: profile.email, farmName: profile.name, userId: Number(row.user_id) }
}

export type ClaimFetch = (url: string) => Promise<Response>

const fetchClaimFile: ClaimFetch = url => fetchPublicUrl(url, { headers: { 'Accept': 'text/plain', 'User-Agent': 'OpenFarming-Claim/1.0' } }, { maxRedirects: 0, timeoutMs: 5_000, maxBytes: 4_096 })

/** Whether the file with this claim's line is on the farm's website. */
export async function websiteHasToken(website: string, token: string, fetcher: ClaimFetch = fetchClaimFile): Promise<boolean> {
  for (const host of claimHosts(website)) {
    try {
      const answer = await fetcher(`https://${host}${CLAIM_FILE_PATH}`)
      if (answer.status === 200 && (await answer.text()).split(/\s+/).includes(token))
        return true
    }
    catch {
      // Not there, not reachable or not a public address: the other host may be.
    }
  }
  return false
}

export type VerifyOutcome
  = | { ok: true, farmId: number, slug: string, profileId: number }
    | { ok: false, reason: 'none' | 'code' | 'expired' | 'attempts' | 'website' | 'taken' | 'limit' | 'holding' }

/** Check the proof of one's own open claim and, when it holds, hand over the page. */
export async function verifyClaim(claimId: number, userId: number, code: unknown, options: { now?: Date, fetcher?: ClaimFetch } = {}): Promise<VerifyOutcome> {
  const now = options.now ?? new Date()
  const row = await db.selectFrom('farm_claims').selectAll().where('id', '=', claimId).where('user_id', '=', userId).where('status', '=', 'pending').executeTakeFirst() as Row | undefined
  if (!row || row.method === 'review')
    return { ok: false, reason: 'none' }

  if (row.method === 'email') {
    // Counted before it is compared, so guesses sent at once are counted too.
    const [counted] = await db.unsafe<Row>('UPDATE farm_claims SET code_attempts = code_attempts + 1 WHERE id = ? AND status = \'pending\' AND code_attempts < ? RETURNING code_hash, code_expires_at', [claimId, MAX_CODE_ATTEMPTS])
    if (!counted)
      return { ok: false, reason: 'attempts' }
    if (!counted.code_hash || Date.parse(String(counted.code_expires_at)) <= now.getTime())
      return { ok: false, reason: 'expired' }
    const given = Buffer.from(codeDigest(claimId, cleanLine(code, 20).replace(/\D/g, '')))
    const expected = Buffer.from(String(counted.code_hash))
    if (given.length !== expected.length || !timingSafeEqual(given, expected))
      return { ok: false, reason: 'code' }
  }
  else {
    const profile = await db.selectFrom('farm_profiles').select(['website']).where('id', '=', Number(row.farm_profile_id)).executeTakeFirst()
    if (!await websiteHasToken(String(profile?.website ?? ''), String(row.website_token ?? ''), options.fetcher))
      return { ok: false, reason: 'website' }
  }
  return approveClaim(claimId, null, now)
}

class ClaimStopped extends Error {
  constructor(readonly reason: 'none' | 'taken' | 'holding') {
    super(reason)
  }
}

/**
 * Hand the page over: to the holding the claimant named, to a new one made
 * from the listing, or with the ownerless holding behind it. Everything is
 * looked at again inside the write, because another claim may have been first.
 */
export async function approveClaim(claimId: number, decidedBy: number | null, now = new Date()): Promise<VerifyOutcome> {
  const at = now.toISOString()
  try {
    return await inTransaction(async (trx): Promise<VerifyOutcome> => {
      const claim = await trx.selectFrom('farm_claims').selectAll().where('id', '=', claimId).where('status', '=', 'pending').executeTakeFirst() as Row | undefined
      if (!claim)
        throw new ClaimStopped('none')
      const listing = await trx.selectFrom('farm_profiles').selectAll().where('id', '=', Number(claim.farm_profile_id)).executeTakeFirst() as Row | undefined
      if (!listing)
        throw new ClaimStopped('none')
      const profile = profileFromRow(listing)
      const target = claim.target_farm_id == null ? null : Number(claim.target_farm_id)
      const own = profile.farmId !== null && profile.farmId === target && Boolean(profile.claimedAt)
      if (!own && !canBeClaimed(profile))
        throw new ClaimStopped('taken')

      const farmId = own ? target! : await holdingForClaim(trx, profile, target, Number(claim.user_id), at)
      await trx.updateTable('farm_profiles').set({
        farm_id: farmId,
        claimed_at: profile.claimedAt || at,
        verified_at: at,
        verified_via: CLAIM_METHODS.find(method => method === claim.method) ?? 'review',
        updated_at: at,
      }).where('id', '=', profile.id).execute()
      await trx.updateTable('farm_claims').set({ status: 'approved', target_farm_id: farmId, decided_by: decidedBy, decided_at: at, code_hash: null, updated_at: at }).where('id', '=', claimId).execute()
      // Nobody else's claim can come true any more.
      await trx.updateTable('farm_claims').set({ status: 'rejected', decided_by: decidedBy, decided_at: at, code_hash: null, updated_at: at }).where('farm_profile_id', '=', profile.id).where('status', '=', 'pending').execute()
      return { ok: true, farmId, slug: profile.slug, profileId: profile.id }
    }, sqliteWriteOptions())
  }
  catch (error) {
    if (error instanceof ClaimStopped)
      return { ok: false, reason: error.reason }
    if (error instanceof HoldingLimitReached)
      return { ok: false, reason: 'limit' }
    throw error
  }
}

async function holdingForClaim(trx: TransactionDb, profile: FarmProfileRecord, target: number | null, userId: number, at: string): Promise<number> {
  if (profile.farmId) {
    // The ownerless holding behind the listing becomes the claimant's.
    const handed = await trx.updateTable('farms').set({ user_id: userId, updated_at: at }).where('id', '=', profile.farmId).where('user_id', 'is', null).where('deleted_at', 'is', null).returning(['id']).executeTakeFirst()
    if (!handed)
      throw new ClaimStopped('taken')
    return profile.farmId
  }
  if (target === null)
    return insertHolding(trx, userId, { name: profile.name, region: profile.region || 'Germany', segment: 'arable', hectares: profile.hectares ?? 0 }, at)
  // Still the claimant's, and still without a page of its own.
  const farm = await trx.selectFrom('farms').select(['id']).where('id', '=', target).where('user_id', '=', userId).where('deleted_at', 'is', null).executeTakeFirst()
  if (!farm || await trx.selectFrom('farm_profiles').select(['id']).where('farm_id', '=', target).executeTakeFirst())
    throw new ClaimStopped('holding')
  return target
}

/** Staff say no, with a reason the claimant is shown. */
export async function rejectClaim(claimId: number, staffId: number, note: unknown, now = new Date()): Promise<boolean> {
  const at = now.toISOString()
  const row = await db.updateTable('farm_claims').set({ status: 'rejected', decided_by: staffId, decided_at: at, decision_note: cleanLine(note, 500), code_hash: null, updated_at: at }).where('id', '=', claimId).where('status', '=', 'pending').returning(['id']).executeTakeFirst()
  return Boolean(row)
}
