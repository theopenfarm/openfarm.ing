import type { ImpersonationSession } from '@stacksjs/auth'
import {
  createDatabaseImpersonationStore,
  createImpersonationService,
  findToken,
  IMPERSONATION_HEADER,
  shouldSecureAuthCookie,
} from '@stacksjs/auth'
import { assignRole, hasFreshRole } from '@stacksjs/auth/rbac'
import { config } from '@stacksjs/config'
import { db, verifyAuditChain } from '@stacksjs/database'
import { log } from '@stacksjs/logging'
import { parseScopes } from '@stacksjs/auth/tokens'
import { ADMIN_ROLES } from './staff-access'

/**
 * Audited support viewing ("View as user") built on Stacks' native
 * `@stacksjs/auth` impersonation engine (`auth_impersonations` + hash-chained
 * `auth_privileged_audits`).
 *
 * Key security invariants enforced here and in `@stacksjs/auth`:
 * - Actor must hold a fresh `super-admin` role in guard `platform` (never cached).
 * - Original administrator login cookie (`auth-token`) is preserved; the
 *   15-minute support credential lives in a separate `HttpOnly; SameSite=Lax`
 *   cookie (`of_impersonation`) and is never exposed to page scripts or offline storage.
 * - Strictly read-only (`GET` only; `HEAD` and all write methods are rejected).
 * - Nesting and self-impersonation are rejected.
 * - Every start, access, and end transition is atomically appended to the
 *   hash-chained `auth_privileged_audits` ledger (`buddy audit-log:verify`).
 */

export const IMPERSONATION_COOKIE = 'of_impersonation'
export const IMPERSONATION_MAX_AGE_SECONDS = 15 * 60
export const PLATFORM_GUARD = 'platform'
export const SUPPORT_VIEW_ROLE = 'super-admin'

export interface ActiveImpersonation {
  sessionId: string
  actorId: number
  actorName: string
  actorEmail: string
  subjectId: number
  subjectName: string
  subjectEmail: string
  reason: string
  expiresAt: number
}

export interface ImpersonatableUserSummary {
  id: number
  name: string
  email: string
  emailVerified: boolean
  isDemo: boolean
  holdings: Array<{ id: number, name: string, region: string, segment: string }>
  activeTreeAdoptions: number
}

/**
 * Policy callback for `config/auth.ts` (`auth.impersonation.eligible`).
 * Fails closed on disabled, missing, or erased accounts.
 */
export async function isImpersonationAccountEligible(userId: number): Promise<boolean> {
  if (!Number.isSafeInteger(userId) || userId <= 0)
    return false
  try {
    const row = await db.selectFrom('users')
      .select(['id', 'email', 'disabled_at'])
      .where('id', '=', userId)
      .executeTakeFirst() as { id?: unknown, email?: unknown, disabled_at?: unknown } | undefined
    if (!row?.id)
      return false
    if (row.disabled_at)
      return false
    const email = String(row.email ?? '').trim().toLowerCase()
    if (!email || email.startsWith('erased-'))
      return false
    return true
  }
  catch {
    return false
  }
}

/**
 * Policy callback for `config/auth.ts` (`auth.impersonation.workspaceId`).
 * Resolves the viewed user's actual owned holding from the database rather
 * than trusting any client-supplied header.
 */
export async function resolveImpersonationWorkspaceId(_request: Request, subjectId: number): Promise<string | null> {
  if (!Number.isSafeInteger(subjectId) || subjectId <= 0)
    return null
  try {
    const farm = await db.selectFrom('farms')
      .select(['id'])
      .where('user_id', '=', subjectId)
      .where('deleted_at', 'is', null)
      .orderBy('id', 'asc')
      .executeTakeFirst() as { id?: unknown } | undefined
    if (farm?.id)
      return `farm:${Number(farm.id)}`
    return `user:${subjectId}`
  }
  catch {
    return null
  }
}

/** Whether this account currently holds Stacks' fresh `super-admin` platform role. */
export async function canImpersonateUsers(userId: unknown): Promise<boolean> {
  const id = Number(userId)
  if (!Number.isSafeInteger(id) || id <= 0)
    return false
  if (config.auth?.impersonation?.enabled !== true)
    return false
  try {
    return await hasFreshRole(id, SUPPORT_VIEW_ROLE, PLATFORM_GUARD)
      && await isImpersonationAccountEligible(id)
  }
  catch (error) {
    log.warn(`[impersonation] authority check failed for user ${id}: ${error instanceof Error ? error.message : String(error)}`)
    return false
  }
}

/** Grants the Stacks native `super-admin` role in guard `platform` to an account. */
export async function grantSupportViewRole(userId: number, now = new Date()): Promise<void> {
  const stamp = now.toISOString()
  await db.unsafe(
    'INSERT OR IGNORE INTO roles(name, guard_name, created_at, updated_at) VALUES (?, ?, ?, ?)',
    [SUPPORT_VIEW_ROLE, PLATFORM_GUARD, stamp, stamp],
  )
  await assignRole({ id: userId }, SUPPORT_VIEW_ROLE, PLATFORM_GUARD)
}

/**
 * Trusted operator CLI helper: grants Stacks' `super-admin` (`platform`) role
 * to every verified user who already holds an Open Farming admin role.
 */
export async function grantSupportViewToExistingAdmins(now = new Date()): Promise<string[]> {
  const placeholders = ADMIN_ROLES.map(() => '?').join(', ')
  const rows = await db.unsafe<{ id: unknown, email: unknown }>(
    `SELECT DISTINCT users.id, users.email
     FROM users
     INNER JOIN user_roles ON user_roles.user_id = users.id
     INNER JOIN roles ON roles.id = user_roles.role_id
     WHERE roles.name IN (${placeholders})
       AND users.email_verified_at IS NOT NULL
       AND users.disabled_at IS NULL
     ORDER BY users.id ASC`,
    [...ADMIN_ROLES],
  )
  const granted: string[] = []
  for (const row of rows) {
    const id = Number(row.id)
    if (!Number.isSafeInteger(id) || id <= 0)
      continue
    await grantSupportViewRole(id, now)
    granted.push(String(row.email ?? `user:${id}`))
  }
  return granted
}

/** Build the HttpOnly Set-Cookie header for an active support-view credential. */
export function impersonationCookie(credential: string, expiresAtMs: number): string {
  const maxAge = Math.max(1, Math.min(IMPERSONATION_MAX_AGE_SECONDS, Math.ceil((expiresAtMs - Date.now()) / 1000)))
  const secure = shouldSecureAuthCookie() ? '; Secure' : ''
  return `${IMPERSONATION_COOKIE}=${encodeURIComponent(credential)}; Path=/; Max-Age=${maxAge}; HttpOnly; SameSite=Lax${secure}`
}

/** Clear the support-view cookie immediately. */
export function clearImpersonationCookie(): string {
  const secure = shouldSecureAuthCookie() ? '; Secure' : ''
  return `${IMPERSONATION_COOKIE}=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax${secure}`
}

/** Pull a cookie value out of a raw Cookie header (last match wins). */
function readCookieValue(cookieHeader: string, name: string): string | null {
  let found: string | null = null
  for (const part of cookieHeader.split(';')) {
    const index = part.indexOf('=')
    if (index === -1)
      continue
    if (part.slice(0, index).trim() !== name)
      continue
    try {
      const val = decodeURIComponent(part.slice(index + 1).trim())
      if (val.length > 0)
        found = val
    }
    catch {
      return null
    }
  }
  return found
}

/** Reads any impersonation credential from either the Stacks header or the HttpOnly cookie. */
export function readImpersonationCredential(request: { headers?: Headers | null } | null | undefined): string | null {
  if (!request?.headers)
    return null
  const fromHeader = request.headers.get?.(IMPERSONATION_HEADER)?.trim()
  if (fromHeader)
    return fromHeader
  const cookieHeader = request.headers.get?.('cookie') ?? ''
  return readCookieValue(cookieHeader, IMPERSONATION_COOKIE)
}

/** Reads the impersonation credential during an stx SSR render. */
export function currentPageImpersonationCredential(): string | null {
  const context = (globalThis as { requestContext?: { cookie?: (name: string) => string | null, header?: (name: string) => string | null } }).requestContext
  const fromHeader = context?.header?.(IMPERSONATION_HEADER)?.trim()
  if (fromHeader)
    return fromHeader
  return context?.cookie?.(IMPERSONATION_COOKIE)?.trim() || null
}

/**
 * Resolves a support-view credential using Stacks' native `createImpersonationService`
 * + `createDatabaseImpersonationStore`, validating the exact parent session, fresh
 * `super-admin` (`platform`) role, actor/subject eligibility, expiry, revocation,
 * `GET`-only method, and writing an atomic hash-chained audit entry.
 */
export async function resolveSupportView(params: {
  parentAuthToken: string
  credential: string
  method: string
  path: string
}): Promise<{
  session: ImpersonationSession
  actor: { id: number, name: string, email: string }
  subject: { id: number, name: string, email: string, emailVerified: boolean }
} | null> {
  const policy = config.auth?.impersonation
  if (policy?.enabled !== true || typeof policy.eligible !== 'function')
    return null
  if (params.method.toUpperCase() !== 'GET')
    return null

  try {
    const tokenRow = await findToken(params.parentAuthToken) as {
      id?: unknown
      userId?: unknown
      user_id?: unknown
      revoked?: unknown
      expiresAt?: Date | string | null
      expires_at?: Date | string | null
      scopes?: unknown
    } | null
    const rawUserId = tokenRow?.userId ?? tokenRow?.user_id
    if (!tokenRow?.id || !rawUserId || tokenRow.revoked)
      return null
    const rawExpiry = tokenRow.expiresAt ?? tokenRow.expires_at
    if (rawExpiry) {
      const expiryMs = rawExpiry instanceof Date ? rawExpiry.getTime() : Date.parse(String(rawExpiry))
      if (Number.isFinite(expiryMs) && expiryMs <= Date.now())
        return null
    }
    if (!parseScopes(tokenRow.scopes as string | string[] | null).includes('*'))
      return null

    const actorId = Number(rawUserId)
    if (!Number.isSafeInteger(actorId) || actorId <= 0)
      return null
    const actorRow = await db.selectFrom('users')
      .select(['id', 'name', 'email'])
      .where('id', '=', actorId)
      .executeTakeFirst() as { id?: unknown, name?: unknown, email?: unknown } | undefined
    if (!actorRow?.id)
      return null
    const actorSessionId = String(tokenRow.id)

    const service = createImpersonationService(createDatabaseImpersonationStore(), {
      async currentActor() {
        return null
      },
      async mayImpersonate(expectedActor, expectedSession, subjectId) {
        return expectedActor === actorId
          && expectedSession === actorSessionId
          && await hasFreshRole(actorId, SUPPORT_VIEW_ROLE, PLATFORM_GUARD)
          && await policy.eligible(actorId)
          && await policy.eligible(subjectId)
      },
      async workspaceId(subjectId) {
        return resolveImpersonationWorkspaceId(new Request(`https://openfarm.ing${params.path}`), subjectId)
      },
    })

    const session = await service.resolve(params.credential, {
      method: params.method.toUpperCase(),
      path: params.path,
    })
    if (!session)
      return null

    const subjectRow = await db.selectFrom('users')
      .select(['id', 'name', 'email', 'email_verified_at'])
      .where('id', '=', session.subjectId)
      .executeTakeFirst() as { id?: unknown, name?: unknown, email?: unknown, email_verified_at?: unknown } | undefined
    if (!subjectRow?.id)
      return null

    return {
      session,
      actor: {
        id: actorId,
        name: String(actorRow.name ?? ''),
        email: String(actorRow.email ?? ''),
      },
      subject: {
        id: Number(subjectRow.id),
        name: String(subjectRow.name ?? ''),
        email: String(subjectRow.email ?? ''),
        emailVerified: Boolean(subjectRow.email_verified_at),
      },
    }
  }
  catch (error) {
    log.warn(`[impersonation] support-view resolution failed: ${error instanceof Error ? error.message : String(error)}`)
    return null
  }
}

/**
 * Ends a support-view session using Stacks' native `createImpersonationService`,
 * ensuring only the original administrator session can end it and writing the
 * hash-chained `ended` audit record.
 */
export async function endSupportViewForToken(parentAuthToken: string, credential: string): Promise<boolean> {
  try {
    const tokenRow = await findToken(parentAuthToken) as { id?: unknown, userId?: unknown, user_id?: unknown, revoked?: unknown } | null
    const rawUserId = tokenRow?.userId ?? tokenRow?.user_id
    if (!tokenRow?.id || !rawUserId || tokenRow.revoked)
      return false
    const actorId = Number(rawUserId)
    const actorSessionId = String(tokenRow.id)
    const service = createImpersonationService(createDatabaseImpersonationStore(), {
      async currentActor() {
        return { userId: actorId, sessionId: actorSessionId, impersonating: false }
      },
      async mayImpersonate() {
        return false
      },
    })
    await service.end(credential)
    return true
  }
  catch (error) {
    log.warn(`[impersonation] failed to end support-view session: ${error instanceof Error ? error.message : String(error)}`)
    return false
  }
}

/**
 * Lists eligible accounts that an administrator can view as (demo farm owners,
 * tree adopters, and customer accounts), excluding the actor themselves and any
 * disabled/erased accounts. Demo accounts sort first so admins spot them immediately.
 */
export async function listImpersonatableUsers(actorId: number): Promise<ImpersonatableUserSummary[]> {
  if (!await canImpersonateUsers(actorId))
    return []

  const users = await db.selectFrom('users')
    .select(['id', 'name', 'email', 'email_verified_at', 'disabled_at'])
    .where('id', '!=', actorId)
    .where('disabled_at', 'is', null)
    .orderBy('id', 'asc')
    .limit(100)
    .execute() as Array<{ id: unknown, name: unknown, email: unknown, email_verified_at: unknown, disabled_at: unknown }>

  const eligibleUsers = users.filter((u) => {
    const email = String(u.email ?? '').trim().toLowerCase()
    return email.length > 0 && !email.startsWith('erased-')
  })
  if (eligibleUsers.length === 0)
    return []

  const userIds = eligibleUsers.map(u => Number(u.id))
  const [farms, adoptions, adminRows] = await Promise.all([
    Promise.resolve(db.selectFrom('farms')
      .select(['id', 'user_id', 'name', 'region', 'segment'])
      .where('deleted_at', 'is', null)
      .where('user_id', 'in', userIds)
      .orderBy('id', 'asc')
      .execute() as Promise<Array<{ id: unknown, user_id: unknown, name: unknown, region: unknown, segment: unknown }>>).catch(() => []),
    Promise.resolve(db.selectFrom('tree_adoptions')
      .select(['user_id'])
      .where('user_id', 'in', userIds)
      .where('status', 'in', ['active', 'canceling', 'past_due'])
      .execute() as Promise<Array<{ user_id: unknown }>>).catch(() => []),
    Promise.resolve(db.unsafe<{ user_id: unknown }>(
      `SELECT DISTINCT user_roles.user_id FROM user_roles
       INNER JOIN roles ON roles.id = user_roles.role_id
       WHERE roles.name IN (${ADMIN_ROLES.map(() => '?').join(', ')})`,
      [...ADMIN_ROLES],
    )).catch(() => [] as Array<{ user_id: unknown }>),
  ])

  const adminIdSet = new Set(adminRows.map(r => Number(r.user_id)))
  const farmsByUser = new Map<number, Array<{ id: number, name: string, region: string, segment: string }>>()
  for (const f of farms) {
    const uid = Number(f.user_id)
    const list = farmsByUser.get(uid) ?? []
    list.push({ id: Number(f.id), name: String(f.name ?? ''), region: String(f.region ?? ''), segment: String(f.segment ?? '') })
    farmsByUser.set(uid, list)
  }
  const adoptionsByUser = new Map<number, number>()
  for (const a of adoptions) {
    const uid = Number(a.user_id)
    adoptionsByUser.set(uid, (adoptionsByUser.get(uid) ?? 0) + 1)
  }

  return eligibleUsers
    // Do not list fellow platform admins as support-view targets by default.
    .filter(u => !adminIdSet.has(Number(u.id)))
    .map((u) => {
      const id = Number(u.id)
      const email = String(u.email ?? '').trim().toLowerCase()
      const isDemo = email === 'demo@openfarm.ing' || email.endsWith('@demo.openfarm.ing')
      return {
        id,
        name: String(u.name ?? email),
        email,
        emailVerified: Boolean(u.email_verified_at),
        isDemo,
        holdings: farmsByUser.get(id) ?? [],
        activeTreeAdoptions: adoptionsByUser.get(id) ?? 0,
      }
    })
    .sort((a, b) => Number(b.isDemo) - Number(a.isDemo) || b.holdings.length - a.holdings.length || a.name.localeCompare(b.name))
}

export interface PrivilegedAuditPreviewRow {
  id: string
  event: string
  actorId: number
  subjectId: number | null
  reason: string
  workspaceId: string | null
  occurredAt: string
}

/**
 * Returns the latest hash-chained entries from `auth_privileged_audits` and
 * live cryptographic chain status for verified platform super-admins.
 */
export async function recentPrivilegedAudits(
  actorId: number,
  limit = 10,
): Promise<{ chainStatus: string, rows: PrivilegedAuditPreviewRow[] }> {
  if (!await canImpersonateUsers(actorId))
    return { chainStatus: 'unknown', rows: [] }
  try {
    const [chain, rawRows] = await Promise.all([
      verifyAuditChain('auth_privileged_audits').catch(() => ({ status: 'unknown' })),
      Promise.resolve(
        db.selectFrom('auth_privileged_audits')
          .select(['id', 'event', 'actor_id', 'subject_id', 'details', 'occurred_at', 'chain_seq'])
          .orderBy('chain_seq', 'desc')
          .limit(Math.max(1, Math.min(25, limit)))
          .execute() as Promise<Array<Record<string, unknown>>>,
      ).catch(() => []),
    ])
    return {
      chainStatus: String((chain as { status?: unknown }).status ?? 'unknown'),
      rows: rawRows.map((r) => {
        let details: Record<string, unknown> = {}
        try { details = JSON.parse(String(r.details ?? '{}')) as Record<string, unknown> }
        catch {}
        const rawTime = Number(r.occurred_at ?? 0)
        const occurredAt = Number.isFinite(rawTime) && rawTime > 0
          ? new Date(rawTime).toISOString()
          : String(r.occurred_at ?? '')
        const reason = String(details.reason ?? details.path ?? details.action ?? '').slice(0, 140)
        return {
          id: String(r.id ?? ''),
          event: String(r.event ?? ''),
          actorId: Number(r.actor_id ?? 0),
          subjectId: r.subject_id != null ? Number(r.subject_id) : null,
          reason,
          workspaceId: details.workspaceId ? String(details.workspaceId) : null,
          occurredAt,
        }
      }),
    }
  }
  catch {
    return { chainStatus: 'unknown', rows: [] }
  }
}
