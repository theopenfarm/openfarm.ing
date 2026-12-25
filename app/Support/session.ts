import type { ApiKeyScope } from './integrations/scoped-keys'
import type { ActiveImpersonation } from './impersonation'
import { Auth, authCookieName, findToken } from '@stacksjs/auth'
import { passwordChangePending } from '@stacksjs/auth/password-change'
import { log } from '@stacksjs/logging'
import {
  currentPageImpersonationCredential,
  readImpersonationCredential,
  resolveSupportView,
} from './impersonation'
import { verifyFarmApiKey } from './integrations/scoped-keys'
import { closeHoldingStreamsForUser } from './realtime/stream-hub'
import { checkCanaryTripwire } from './security/canary-mtls'
import { ipMatchesCidr } from './security/network-threat-guard'
import { opsKvUpdate } from './sqlite-kv'

/**
 * Who is signed in, for a server-rendered page or action.
 *
 * Uses `authCookieName()` from `@stacksjs/auth` so cookie reading always stays
 * in lockstep with `authCookie()` and `logoutCookie()`.
 */
export interface SignedInFarmer {
  id: number
  name: string
  email: string
  emailVerified: boolean
  /** Populated when a verified platform admin is actively support-viewing this user. */
  impersonation?: ActiveImpersonation
}

/** Per-request memoization so multiple partials on one SSR render audit once. Never shared across requests. */
const requestUserMemo = new WeakMap<object, Promise<SignedInFarmer | null>>()

function requestPathFrom(rawUrl: string | undefined): string {
  if (!rawUrl)
    return '/'
  try {
    return new URL(rawUrl, 'https://openfarm.ing').pathname || '/'
  }
  catch {
    return '/'
  }
}

/**
 * Resolves the underlying signed-in account directly from the primary auth token,
 * ignoring any support-view credential. Used by platform administration endpoints
 * and impersonation start/stop flows.
 */
export async function resolveRawParentUser(request: { headers?: Headers | null } | null | undefined): Promise<SignedInFarmer | null> {
  const token = requestSessionToken(request)
  return token ? resolve(token) : null
}

async function resolveWithSupportView(params: {
  parentToken: string
  credential: string | null
  method: string
  path: string
}): Promise<SignedInFarmer | null> {
  if (!params.credential)
    return resolve(params.parentToken)

  const viewed = await resolveSupportView({
    parentAuthToken: params.parentToken,
    credential: params.credential,
    method: params.method,
    path: params.path,
  })
  if (!viewed)
    return null

  return {
    id: viewed.subject.id,
    name: viewed.subject.name,
    email: viewed.subject.email,
    emailVerified: viewed.subject.emailVerified,
    impersonation: {
      sessionId: viewed.session.id,
      actorId: viewed.actor.id,
      actorName: viewed.actor.name,
      actorEmail: viewed.actor.email,
      subjectId: viewed.subject.id,
      subjectName: viewed.subject.name,
      subjectEmail: viewed.subject.email,
      reason: viewed.session.reason,
      expiresAt: viewed.session.expiresAt,
    },
  }
}

/**
 * The signed-in farmer, from a request that carries the login cookie.
 *
 * Never falls back to ambient `globalThis.requestContext` when a request object
 * is passed, preventing stale render context from leaking across requests.
 */
export async function userFromRequest(request: { headers?: Headers, method?: string, url?: string } | null | undefined): Promise<SignedInFarmer | null> {
  if (!request)
    return currentUser()

  const token = readCookie(request.headers?.get?.('cookie') ?? '', authCookieName())
  if (!token)
    return null
  const credential = readImpersonationCredential(request)
  if (!credential)
    return resolve(token)

  const cached = requestUserMemo.get(request)
  if (cached)
    return cached
  const promise = resolveWithSupportView({
    parentToken: token,
    credential,
    method: String(request.method || 'GET'),
    path: requestPathFrom(request.url),
  })
  requestUserMemo.set(request, promise)
  return promise
}

/**
 * The signed-in farmer for native desktop/mobile JSON endpoints, accepting
 * either an `Authorization: Bearer <token>` header or the standard session cookie.
 */
export async function userFromNativeRequest(request: { headers?: Headers, method?: string, url?: string } | null | undefined): Promise<SignedInFarmer | null> {
  if (!request)
    return currentUser()

  const token = requestSessionToken(request)
  if (!token)
    return null
  const credential = readImpersonationCredential(request)
  if (!credential)
    return resolve(token)

  const cached = requestUserMemo.get(request)
  if (cached)
    return cached
  const promise = resolveWithSupportView({
    parentToken: token,
    credential,
    method: String(request.method || 'GET'),
    path: requestPathFrom(request.url),
  })
  requestUserMemo.set(request, promise)
  return promise
}

/** The token `userFromNativeRequest` signs this request in with. */
export function requestSessionToken(request: { headers?: Headers | null } | null | undefined): string | null {
  const authHeader = request?.headers?.get?.('authorization')?.trim() ?? ''
  // Fail closed when an explicit Authorization: Bearer header is sent; never fall back to cookies.
  if (/^bearer\s+/i.test(authHeader))
    return authHeader.replace(/^bearer\s+/i, '').trim() || null
  return readCookie(request?.headers?.get?.('cookie') ?? '', authCookieName())
}

/**
 * The id of the access token this request signed in with, checked against
 * the user's own unrevoked tokens. Undefined when it cannot be told, so a
 * caller never mistakes another session for this one.
 */
export async function currentSessionTokenId(userId: number, request: { headers?: Headers } | null | undefined): Promise<number | undefined> {
  const active = (await Auth.tokens(userId)).filter(t => !t.revoked)
  const owned = (id: number) => Number.isSafeInteger(id) && id > 0 && active.some(t => Number(t.id) === id)
  try {
    const current = Number((await Auth.currentAccessToken())?.id)
    if (owned(current))
      return current
  }
  catch {
    // No token in the framework's request scope: the request itself is read below.
  }

  // Outside the framework's request scope: resolve the token the request carries.
  for (const raw of allSessionTokensFromRequest(request)) {
    const id = Number((await findToken(raw))?.id)
    if (owned(id))
      return id
  }
  return undefined
}

/**
 * Sign the user out everywhere but here: every other access token and its
 * refresh token, and their open event streams. Answers false, revoking
 * nothing, when this request's own session cannot be identified.
 */
export async function revokeOtherSessions(userId: number, request: { headers?: Headers } | null | undefined): Promise<boolean> {
  const keep = await currentSessionTokenId(userId, request)
  if (!keep)
    return false
  await Auth.revokeOtherTokens(userId, { exceptTokenId: keep })
  closeHoldingStreamsForUser(userId, { exceptTokenId: keep })
  return true
}

/**
 * Extract every distinct auth-cookie token (plus any `Authorization: Bearer`
 * token) carried by `request` so sign-out revokes all of them cleanly even when
 * duplicate path/domain cookies exist.
 */
export function allSessionTokensFromRequest(request: { headers?: Headers } | null | undefined): string[] {
  const tokens = new Set<string>()
  const cookieHeader = request?.headers?.get?.('cookie') ?? ''
  const cookieName = authCookieName()

  for (const part of cookieHeader.split(';')) {
    const index = part.indexOf('=')
    if (index === -1)
      continue
    if (part.slice(0, index).trim() !== cookieName)
      continue
    try {
      const value = decodeURIComponent(part.slice(index + 1).trim())
      if (value.length > 0)
        tokens.add(value)
    }
    catch {
      // A cookie that does not decode was not set by this site.
    }
  }

  const authHeader = request?.headers?.get?.('authorization')?.trim() ?? ''
  if (/^bearer\s+/i.test(authHeader)) {
    const bearer = authHeader.replace(/^bearer\s+/i, '').trim()
    if (bearer.length > 0)
      tokens.add(bearer)
  }

  return [...tokens]
}

/** Pull one cookie out of a Cookie header safely (last match wins). */
function readCookie(header: string, name: string): string | null {
  let found: string | null = null

  for (const part of header.split(';')) {
    const index = part.indexOf('=')
    if (index === -1)
      continue

    const key = part.slice(0, index).trim()
    if (key !== name)
      continue

    try {
      const value = decodeURIComponent(part.slice(index + 1).trim())
      if (value.length > 0)
        found = value
    }
    catch {
      return null
    }
  }

  return found
}

/**
 * The person behind a token. An account that still has a password somebody
 * else chose counts as signed out everywhere until it has its own: only
 * `personChoosingPassword()` lets it through, for the page that sets one.
 */
async function resolve(token: string, choosingPassword = false): Promise<SignedInFarmer | null> {
  try {
    const user = await Auth.getUserFromToken(token)
    if (!user?.id || (!choosingPassword && await passwordChangePending(Number(user.id))))
      return null

    return {
      id: Number(user.id),
      name: String((user as { name?: unknown }).name ?? ''),
      email: String((user as { email?: unknown }).email ?? ''),
      emailVerified: Boolean((user as { email_verified_at?: unknown }).email_verified_at),
    }
  }
  catch (error) {
    log.warn(`[session] token resolution failed: ${error instanceof Error ? error.message : String(error)}`)
    return null
  }
}

/** The session token of the page being rendered. */
export function currentSessionToken(): string | null {
  const context = (globalThis as { requestContext?: { cookie?: (name: string) => string | null } }).requestContext
  return context?.cookie?.(authCookieName()) || null
}

/** The signed-in person who has to choose their own password before anything else, on the page being rendered. */
export async function personChoosingPassword(): Promise<SignedInFarmer | null> {
  const token = currentSessionToken()
  const person = token ? await resolve(token, true) : null
  return person && await passwordChangePending(person.id) ? person : null
}

/** Whoever sends the form that changes a password, also when they have to. */
export async function passwordHolder(request: { headers?: Headers }): Promise<SignedInFarmer | null> {
  const token = requestSessionToken(request)
  return token ? resolve(token, true) : null
}

export async function currentUser(): Promise<SignedInFarmer | null> {
  const token = currentSessionToken()
  if (!token)
    return null
  const credential = currentPageImpersonationCredential()
  if (!credential)
    return resolve(token)

  const context = (globalThis as { requestContext?: { url?: () => string, method?: () => string } }).requestContext
  if (context && typeof context === 'object') {
    const cached = requestUserMemo.get(context)
    if (cached)
      return cached
    const promise = resolveWithSupportView({
      parentToken: token,
      credential,
      method: typeof context.method === 'function' ? context.method() : 'GET',
      path: requestPathFrom(typeof context.url === 'function' ? context.url() : '/'),
    })
    requestUserMemo.set(context, promise)
    return promise
  }

  return resolveWithSupportView({
    parentToken: token,
    credential,
    method: 'GET',
    path: '/',
  })
}

/** True when a browser page carries an expired/revoked support-view cookie while the admin's own session is still live. */
export async function hasExpiredSupportViewCookie(): Promise<boolean> {
  const credential = currentPageImpersonationCredential()
  if (!credential)
    return false
  const token = currentSessionToken()
  if (!token)
    return false
  const effective = await currentUser()
  if (effective?.impersonation)
    return false
  return Boolean(await resolve(token))
}

const API_KEY_QUOTA_NS = 'api_key_quota_hits'

export interface ScopedApiKeyAuthResult {
  matched: boolean
  valid: boolean
  farmId?: number
  keyId?: string
  status?: number
  reason?: string
  quotaHeaders: Record<string, string>
}

interface IpRequest { headers?: Headers | null, ip?: string | null | (() => string | null | undefined), remoteAddress?: string | null }

/** The addresses Cloudflare connects from: https://www.cloudflare.com/ips/ */
const CLOUDFLARE_NETWORKS = [
  '173.245.48.0/20', '103.21.244.0/22', '103.22.200.0/22', '103.31.4.0/22', '141.101.64.0/18',
  '108.162.192.0/18', '190.93.240.0/20', '188.114.96.0/20', '197.234.240.0/22', '198.41.128.0/17',
  '162.158.0.0/15', '104.16.0.0/13', '104.24.0.0/14', '172.64.0.0/13', '131.0.72.0/22',
  '2400:cb00::/32', '2606:4700::/32', '2803:f800::/32', '2405:b500::/32', '2405:8100::/32',
  '2a06:98c0::/29', '2c0f:f248::/32',
]

/**
 * The visitor behind `address`. When that is Cloudflare, it names the visitor
 * in `CF-Connecting-IP`, which it always sets itself. From anyone else the
 * header is a claim, and ignored.
 */
function behindCloudflare(address: string | null, headers: Headers | null | undefined): string | null {
  const visitor = headers?.get?.('cf-connecting-ip')?.trim()
  return address && visitor && ipMatchesCidr(visitor, visitor) && CLOUDFLARE_NETWORKS.some(network => ipMatchesCidr(address, network))
    ? visitor
    : address
}

/**
 * Resolve client IP without blindly trusting spoofable `X-Forwarded-For` headers.
 * Only honors `X-Forwarded-For` when `TRUSTED_PROXY_IPS` (addresses or CIDR
 * ranges) is configured and matches the direct socket peer IP (if available).
 */
export function resolveTrustedClientIp(
  request: IpRequest | null | undefined,
): string | null {
  // The router puts `ip` on the request as a method; other callers pass the address itself.
  const direct = typeof request?.ip === 'function' ? request.ip() : request?.ip
  const peer = String(direct ?? request?.remoteAddress ?? '').trim() || null
  const trustedRaw = String(process.env.TRUSTED_PROXY_IPS ?? '').trim()
  if (!trustedRaw)
    return peer
  const rules = trustedRaw.split(',').map(s => s.trim()).filter(Boolean)
  const trusted = (address: string) => rules.some(rule => rule === address || ipMatchesCidr(address, rule))
  if (peer && !trusted(peer) && !rules.includes('*'))
    return behindCloudflare(peer, request?.headers)
  const xff = request?.headers?.get?.('x-forwarded-for') ?? ''
  if (!xff)
    return peer
  const hops = xff.split(',').map(s => s.trim()).filter(Boolean)
  for (let i = hops.length - 1; i >= 0; i--) {
    const hop = hops[i]!
    if (!trusted(hop))
      return behindCloudflare(hop.slice(0, 64), request?.headers)
  }
  return peer
}

/**
 * Authenticates prefixed holding-scoped machine API keys (`Authorization: Bearer of_live_...`
 * or `X-API-Key: of_live_...`) with scope enforcement and per-key sliding-window quota headers.
 */
export function resolveApiKeyAccess(
  request: IpRequest | null | undefined,
  requiredScope: ApiKeyScope,
  limitPerMinute = 120,
): ScopedApiKeyAuthResult {
  const authHeader = request?.headers?.get?.('authorization')?.trim() ?? ''
  const xApiKey = request?.headers?.get?.('x-api-key')?.trim() ?? ''
  const candidate = xApiKey || (/^bearer\s+/i.test(authHeader) ? authHeader.replace(/^bearer\s+/i, '').trim() : '')

  if (candidate.startsWith('of_canary_')) {
    const clientIp = resolveTrustedClientIp(request)
    checkCanaryTripwire(candidate, clientIp)
    return {
      matched: true,
      valid: false,
      status: 401,
      reason: 'Invalid API key.',
      quotaHeaders: {},
    }
  }

  if (!candidate.startsWith('of_live_'))
    return { matched: false, valid: false, quotaHeaders: {} }

  const verified = verifyFarmApiKey(candidate, requiredScope)
  if (!verified.valid || !verified.farmId || !verified.keyId) {
    return {
      matched: true,
      valid: false,
      status: verified.reason?.includes('scope') ? 403 : 401,
      reason: verified.reason ?? 'Invalid API key.',
      quotaHeaders: {},
    }
  }

  const nowMs = Date.now()
  const windowMs = 60_000
  const { allowed, list } = opsKvUpdate<number[], { allowed: boolean, list: number[] }>(
    API_KEY_QUOTA_NS,
    verified.keyId,
    (persisted) => {
      const active = (persisted ?? []).filter(ts => ts > nowMs - windowMs)
      const isAllowed = active.length < limitPerMinute
      if (isAllowed)
        active.push(nowMs)
      return { value: active, ttlSeconds: 70, result: { allowed: isAllowed, list: active } }
    },
    nowMs,
  )

  const remaining = Math.max(0, limitPerMinute - list.length)
  const resetSec = Math.ceil(((list[0] ?? nowMs) + windowMs) / 1000)
  const quotaHeaders: Record<string, string> = {
    'X-RateLimit-Limit': String(limitPerMinute),
    'X-RateLimit-Remaining': String(remaining),
    'X-RateLimit-Reset': String(resetSec),
  }

  if (!allowed) {
    quotaHeaders['Retry-After'] = String(Math.max(1, resetSec - Math.floor(nowMs / 1000)))
    return {
      matched: true,
      valid: false,
      status: 429,
      reason: 'API key rate quota exceeded.',
      quotaHeaders,
    }
  }

  return {
    matched: true,
    valid: true,
    farmId: verified.farmId,
    keyId: verified.keyId,
    quotaHeaders,
  }
}

export interface HoldingApiActor {
  userId: number
  email?: string
  emailVerified?: boolean
  farmId?: number
  apiKeyId?: string
  quotaHeaders: Record<string, string>
}

export function formatActorLabel(actor: HoldingApiActor): string {
  if (actor.email && actor.email.trim())
    return actor.email.trim()
  if (actor.apiKeyId)
    return `api_key:${actor.apiKeyId}`
  return `user:${actor.userId}`
}

export type HoldingApiActorResolution =
  | { ok: true, actor: HoldingApiActor }
  | { ok: false, status: 401 | 403 | 429, code: string, reason: string, quotaHeaders: Record<string, string> }

export async function resolveHoldingApiActorResult(
  request: { headers?: Headers | null } | null | undefined,
  requiredScope: ApiKeyScope,
): Promise<HoldingApiActorResolution> {
  const apiKey = resolveApiKeyAccess(request, requiredScope)
  if (apiKey.matched) {
    if (!apiKey.valid || !apiKey.farmId) {
      const status = (apiKey.status === 429 ? 429 : apiKey.status === 403 ? 403 : 401) as 401 | 403 | 429
      const code = status === 429 ? 'rate_limit_exceeded' : status === 403 ? 'insufficient_scope' : 'invalid_api_key'
      return {
        ok: false,
        status,
        code,
        reason: apiKey.reason ?? 'Invalid API key.',
        quotaHeaders: apiKey.quotaHeaders,
      }
    }
    return {
      ok: true,
      actor: {
        userId: 0,
        farmId: apiKey.farmId,
        apiKeyId: apiKey.keyId,
        quotaHeaders: apiKey.quotaHeaders,
      },
    }
  }
  const farmer = await userFromNativeRequest(request as unknown as { headers: Headers })
  if (!farmer?.id) {
    return {
      ok: false,
      status: 401,
      code: 'unauthorized',
      reason: 'Sign in required.',
      quotaHeaders: {},
    }
  }
  return {
    ok: true,
    actor: {
      userId: Number(farmer.id),
      email: farmer.email,
      emailVerified: farmer.emailVerified,
      quotaHeaders: {},
    },
  }
}

export async function resolveHoldingApiActor(
  request: { headers?: Headers | null } | null | undefined,
  requiredScope: ApiKeyScope,
): Promise<HoldingApiActor | null> {
  const res = await resolveHoldingApiActorResult(request, requiredScope)
  return res.ok ? res.actor : null
}

export type ScopedHolding =
  | { ok: true, actor: HoldingApiActor, farmId: number, farmName?: string, accessVia: 'owner' | 'delegated' | 'staff' | 'api_key', role: string, permits: (scope: string) => boolean, headers: Record<string, string> }
  | { ok: false, response: Response }

/**
 * Resolves both the authenticated actor (scoped API key or signed-in farmer)
 * AND a verified holding `farmId` with zero fallback to holding `#1`.
 * Preserves HTTP 429 quota headers and 403 scope/no-holding errors.
 */
export async function requireScopedHolding(
  request: { headers?: Headers | null, method?: string, get?: (key: string) => unknown, url?: string, jsonBody?: Record<string, unknown> } | null | undefined,
  requiredScope: ApiKeyScope,
  /** `memberScope`: what a signed-in person needs instead, on any field of the holding. API keys still need `requiredScope`. */
  options?: { problemJson?: boolean, memberScope?: string },
): Promise<ScopedHolding> {
  const privateHeaders: Record<string, string> = {
    'Cache-Control': 'private, no-store',
    'Vary': 'Cookie, Authorization',
  }
  const refuse = (status: number, code: string, title: string, detail: string, headers: Record<string, string>) => ({
    ok: false as const,
    response: options?.problemJson
      ? new Response(JSON.stringify({ type: `https://openfarm.ing/problems/${code}`, title, status, detail, code }), {
          status,
          headers: { ...headers, 'Content-Type': 'application/problem+json; charset=utf-8' },
        })
      : Response.json({ ok: false, code, message: detail }, { status, headers }),
  })

  const resolved = await resolveHoldingApiActorResult(request, requiredScope)
  if (!resolved.ok) {
    const title = resolved.status === 429 ? 'Rate limit exceeded' : resolved.status === 403 ? 'Forbidden' : 'Authentication required'
    return refuse(resolved.status, resolved.code, title, resolved.reason, { ...privateHeaders, ...resolved.quotaHeaders })
  }

  const actor = resolved.actor
  const headers = { ...privateHeaders, ...actor.quotaHeaders }
  const { accessibleFarmsFor, allowedFieldIdsForScope, hasHoldingScopePermission } = await import('./dashboard')
  const { requestedHolding } = await import('./holding-request')
  const { noteStaffView, onlyReads } = await import('./staff-access')
  const requested = requestedHolding(request ?? {})
  if (!requested.ok)
    return refuse(422, 'invalid_farm_id', 'Invalid holding', requested.message, headers)

  if (actor.farmId && Number.isSafeInteger(actor.farmId) && actor.farmId > 0) {
    // Reject cross-holding requests when an API key is scoped to a different holding.
    if (requested.id !== null && requested.id !== actor.farmId)
      return refuse(403, 'holding_forbidden', 'Holding forbidden', 'API key is not authorized for the requested holding.', headers)
    return { ok: true, actor, farmId: actor.farmId, accessVia: 'api_key', role: 'api_key', permits: scope => scope === requiredScope, headers }
  }

  const farm = (await accessibleFarmsFor(actor.userId, actor.email, Boolean(actor.emailVerified)))
    .find(holding => (requested.id === null || holding.id === requested.id) && (holding.accessVia !== 'staff' || onlyReads(request)) && (options?.memberScope
      ? allowedFieldIdsForScope(holding, options.memberScope)?.length !== 0
      : hasHoldingScopePermission(holding, requiredScope)))
  if (!farm)
    return refuse(403, 'no_holding', 'Holding required', 'No holding is associated with this account.', headers)
  if (farm.accessVia === 'staff')
    noteStaffView(farm.id, actor.userId)

  return { ok: true, actor, farmId: farm.id, farmName: farm.name, accessVia: farm.accessVia, role: farm.role, permits: scope => hasHoldingScopePermission(farm, scope), headers }
}
