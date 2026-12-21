import type { ApiKeyScope } from './integrations/scoped-keys'
import { Auth, authCookieName } from '@stacksjs/auth'
import { log } from '@stacksjs/logging'
import { verifyFarmApiKey } from './integrations/scoped-keys'
import { closeHoldingStreamsForUser } from './realtime/stream-hub'
import { checkCanaryTripwire } from './security/canary-mtls'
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
}

/**
 * The signed-in farmer, from a request that carries the login cookie.
 *
 * Never falls back to ambient `globalThis.requestContext` when a request object
 * is passed, preventing stale render context from leaking across requests.
 */
export async function userFromRequest(request: { headers?: Headers } | null | undefined): Promise<SignedInFarmer | null> {
  if (!request)
    return currentUser()

  const header = request.headers?.get?.('cookie') ?? ''
  const token = readCookie(header, authCookieName())

  if (!token)
    return null

  return resolve(token)
}

/**
 * The signed-in farmer for native desktop/mobile JSON endpoints, accepting
 * either an `Authorization: Bearer <token>` header or the standard session cookie.
 */
export async function userFromNativeRequest(request: { headers?: Headers } | null | undefined): Promise<SignedInFarmer | null> {
  if (!request)
    return currentUser()

  const authHeader = request.headers?.get?.('authorization')?.trim() ?? ''
  if (/^bearer\s+/i.test(authHeader)) {
    // Fail closed when an explicit Authorization: Bearer header is sent; never fall back to cookies.
    const bearer = authHeader.replace(/^bearer\s+/i, '').trim()
    return bearer.length > 0 ? resolve(bearer) : null
  }

  return userFromRequest(request)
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
  catch {}

  // Outside the framework's request scope: resolve the token the request carries.
  const internal = Auth as unknown as {
    parseToken?: (token: string) => { plainToken: string, encryptedId: string } | null
    decryptTokenId?: (encryptedId: string) => Promise<string | null>
  }
  for (const raw of allSessionTokensFromRequest(request)) {
    try {
      const parsed = internal.parseToken?.(raw)
      const id = parsed?.encryptedId ? Number(await internal.decryptTokenId?.(parsed.encryptedId)) : Number.NaN
      if (owned(id))
        return id
    }
    catch {}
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
    catch {}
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

async function resolve(token: string): Promise<SignedInFarmer | null> {
  try {
    const user = await Auth.getUserFromToken(token)
    if (!user?.id)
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

export async function currentUser(): Promise<SignedInFarmer | null> {
  const context = (globalThis as { requestContext?: { cookie?: (name: string) => string | null } }).requestContext
  const token = context?.cookie?.(authCookieName())

  if (!token)
    return null

  return resolve(token)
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

/**
 * Resolve client IP without blindly trusting spoofable `X-Forwarded-For` headers.
 * Only honors `X-Forwarded-For` when `TRUSTED_PROXY_IPS` is configured and matches
 * the direct socket peer IP (if available).
 */
export function resolveTrustedClientIp(
  request: { headers?: Headers | null, ip?: string | null, remoteAddress?: string | null } | null | undefined,
): string | null {
  const peer = String(request?.ip ?? request?.remoteAddress ?? '').trim() || null
  const trustedRaw = String(process.env.TRUSTED_PROXY_IPS ?? '').trim()
  if (!trustedRaw)
    return peer
  const trustedSet = new Set(trustedRaw.split(',').map(s => s.trim()).filter(Boolean))
  if (peer && !trustedSet.has(peer) && !trustedSet.has('*'))
    return peer
  const xff = request?.headers?.get?.('x-forwarded-for') ?? ''
  if (!xff)
    return peer
  const hops = xff.split(',').map(s => s.trim()).filter(Boolean)
  for (let i = hops.length - 1; i >= 0; i--) {
    const hop = hops[i]!
    if (!trustedSet.has(hop))
      return hop.slice(0, 64)
  }
  return peer
}

/**
 * Authenticates prefixed holding-scoped machine API keys (`Authorization: Bearer of_live_...`
 * or `X-API-Key: of_live_...`) with scope enforcement and per-key sliding-window quota headers.
 */
export function resolveApiKeyAccess(
  request: { headers?: Headers | null, ip?: string | null, remoteAddress?: string | null } | null | undefined,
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

/**
 * Resolves both the authenticated actor (scoped API key or signed-in farmer)
 * AND a verified holding `farmId` with zero fallback to holding `#1`.
 * Preserves HTTP 429 quota headers and 403 scope/no-holding errors.
 */
export async function requireScopedHolding(
  request: { headers?: Headers | null, get?: (key: string) => unknown, url?: string, jsonBody?: Record<string, unknown> } | null | undefined,
  requiredScope: ApiKeyScope,
  options?: { requestedFarmId?: number | null, problemJson?: boolean },
): Promise<
  | { ok: true, actor: HoldingApiActor, farmId: number, farmName?: string, accessVia: 'owner' | 'delegated' | 'api_key', role: string, headers: Record<string, string> }
  | { ok: false, response: Response }
> {
  const privateHeaders: Record<string, string> = {
    'Cache-Control': 'private, no-store',
    'Vary': 'Cookie, Authorization',
  }

  const resolved = await resolveHoldingApiActorResult(request, requiredScope)
  if (!resolved.ok) {
    const headers = { ...privateHeaders, ...resolved.quotaHeaders }
    if (options?.problemJson) {
      return {
        ok: false,
        response: new Response(JSON.stringify({
          type: `https://openfarm.ing/problems/${resolved.code}`,
          title: resolved.status === 429 ? 'Rate limit exceeded' : resolved.status === 403 ? 'Forbidden' : 'Authentication required',
          status: resolved.status,
          detail: resolved.reason,
          code: resolved.code,
        }), {
          status: resolved.status,
          headers: { ...headers, 'Content-Type': 'application/problem+json; charset=utf-8' },
        }),
      }
    }
    return {
      ok: false,
      response: Response.json({ ok: false, code: resolved.code, message: resolved.reason }, { status: resolved.status, headers }),
    }
  }

  const actor = resolved.actor
  const headers = { ...privateHeaders, ...actor.quotaHeaders }
  const { accessibleFarmFor, farmFor, hasHoldingScopePermission, requestedFarmIdFromUrl } = await import('./dashboard')
  const rawReqFarm = options?.requestedFarmId
    ?? request?.get?.('farm_id')
    ?? request?.get?.('farm')
    ?? request?.jsonBody?.farm_id
    ?? request?.jsonBody?.farmId
    ?? request?.jsonBody?.farm
  const parsedReqFarm = rawReqFarm !== undefined && rawReqFarm !== null && String(rawReqFarm).trim() !== ''
    ? Number(rawReqFarm)
    : Number.NaN
  const requestedFarmId = Number.isSafeInteger(parsedReqFarm) && parsedReqFarm > 0
    ? parsedReqFarm
    : requestedFarmIdFromUrl(request?.url)

  if (actor.farmId && Number.isSafeInteger(actor.farmId) && actor.farmId > 0) {
    // Reject cross-holding requests when an API key is scoped to a different holding.
    if (requestedFarmId && requestedFarmId !== actor.farmId) {
      const detail = 'API key is not authorized for the requested holding.'
      if (options?.problemJson) {
        return {
          ok: false,
          response: new Response(JSON.stringify({
            type: 'https://openfarm.ing/problems/holding_forbidden',
            title: 'Holding forbidden',
            status: 403,
            detail,
            code: 'holding_forbidden',
          }), {
            status: 403,
            headers: { ...headers, 'Content-Type': 'application/problem+json; charset=utf-8' },
          }),
        }
      }
      return {
        ok: false,
        response: Response.json({ ok: false, code: 'holding_forbidden', message: detail }, { status: 403, headers }),
      }
    }
    return { ok: true, actor, farmId: actor.farmId, accessVia: 'api_key', role: 'api_key', headers }
  }

  let farm: { id: number, name: string } | null = await farmFor(actor.userId, requestedFarmId)
  let accessVia: 'owner' | 'delegated' = 'owner'
  let role = 'owner'
  if (!farm && actor.email && actor.emailVerified) {
    const delegated = await accessibleFarmFor(actor.userId, actor.email, true, requestedFarmId)
    const matchesRequest = requestedFarmId ? delegated?.id === requestedFarmId : Boolean(delegated)
    if (delegated && matchesRequest && hasHoldingScopePermission(delegated, requiredScope)) {
      farm = { id: delegated.id, name: delegated.name }
      accessVia = 'delegated'
      role = delegated.role
    }
  }
  const farmId = farm?.id ? Number(farm.id) : 0
  if (!Number.isSafeInteger(farmId) || farmId <= 0) {
    const detail = 'No holding is associated with this account.'
    if (options?.problemJson) {
      return {
        ok: false,
        response: new Response(JSON.stringify({
          type: 'https://openfarm.ing/problems/no_holding',
          title: 'Holding required',
          status: 403,
          detail,
          code: 'no_holding',
        }), {
          status: 403,
          headers: { ...headers, 'Content-Type': 'application/problem+json; charset=utf-8' },
        }),
      }
    }
    return {
      ok: false,
      response: Response.json({ ok: false, code: 'no_holding', message: detail }, { status: 403, headers }),
    }
  }

  return { ok: true, actor, farmId, farmName: farm?.name, accessVia, role, headers }
}
