import { config } from '@stacksjs/config'
import { env } from '@stacksjs/env'

function isProduction(): boolean {
  const mode = String(env.APP_ENV || config.app?.env || '').toLowerCase()
  return mode === 'production' || mode === 'prod'
}

function readHeader(request: unknown, name: string): string | null {
  const req = request as {
    header?: (key: string) => string | undefined
    headers?: { get?: (key: string) => string | null, [key: string]: unknown }
  } | null | undefined

  if (!req)
    return null

  if (typeof req.headers?.get === 'function') {
    const value = req.headers.get(name)
    return value === null ? null : String(value)
  }

  if (typeof req.header === 'function') {
    const value = req.header(name)
    return value === undefined ? null : String(value)
  }

  if (req.headers && typeof req.headers === 'object') {
    const direct = req.headers[name] ?? req.headers[name.toLowerCase()]
    if (direct !== undefined && direct !== null)
      return String(direct)
  }

  return null
}

function hasReadableHeaders(request: unknown): boolean {
  const req = request as { header?: unknown, headers?: unknown } | null | undefined
  if (!req)
    return false
  return typeof (req.headers as { get?: unknown } | undefined)?.get === 'function'
    || typeof req.header === 'function'
    || (Boolean(req.headers) && typeof req.headers === 'object')
}

function normalizedAppOrigin(): string | null {
  const raw = String(config.app?.url ?? '').trim()
  if (!raw)
    return null

  try {
    const withScheme = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`
    return new URL(withScheme).origin
  }
  catch {
    return null
  }
}

function allowedOrigins(request: { headers?: Headers, url?: string }): Set<string> {
  const origins = new Set<string>()
  const appOrigin = normalizedAppOrigin()
  if (appOrigin) {
    origins.add(appOrigin)
    try {
      const parsed = new URL(appOrigin)
      if (!parsed.hostname.startsWith('www.') && parsed.hostname.includes('.'))
        origins.add(`${parsed.protocol}//www.${parsed.host}`)
    }
    catch {}
  }

  const prod = isProduction()
  if (!prod && request.url) {
    try {
      const parsed = new URL(request.url)
      origins.add(parsed.origin)
    }
    catch {}
  }

  // Never trust incoming Host headers in production: pin strictly to config.app.url.
  if (!prod) {
    const host = readHeader(request, 'host')?.trim()
    if (host) {
      origins.add(`https://${host}`)
      origins.add(`http://${host}`)
    }
  }

  return origins
}

/**
 * Fetch-Metadata + Origin CSRF guard for cookie-authenticated form POSTs.
 *
 * Fails closed when headers are unreadable, when a cross-site Fetch-Metadata
 * header or foreign Origin/Referer is present, or when a cookie-bearing state
 * change omits all three browser origin signals (`Sec-Fetch-Site`, `Origin`,
 * `Referer`). Non-cookie bearer API clients remain unaffected.
 */
export function isSameOriginRequest(request: { headers?: Headers, url?: string, method?: string } | null | undefined): boolean {
  if (!hasReadableHeaders(request))
    return false

  const fetchSite = readHeader(request, 'sec-fetch-site')?.trim().toLowerCase()
  if (fetchSite && fetchSite !== 'same-origin' && fetchSite !== 'none')
    return false

  const origins = allowedOrigins(request!)
  const origin = readHeader(request, 'origin')?.trim()
  if (origin) {
    if (origin === 'null')
      return false
    return origins.has(origin)
  }

  const referer = readHeader(request, 'referer')?.trim()
  if (referer) {
    try {
      return origins.has(new URL(referer).origin)
    }
    catch {
      return false
    }
  }

  const hasCookie = Boolean(readHeader(request, 'cookie')?.trim())
  const hasBearer = /^bearer\s+\S+/i.test(readHeader(request, 'authorization')?.trim() ?? '')
  // Reject cookie-bearing state changes lacking Origin/Referer unless Sec-Fetch-Site is explicitly same-origin.
  if (hasCookie && !hasBearer && fetchSite !== 'same-origin')
    return false

  return true
}

export function sameOriginRejection(): Response {
  return Response.json(
    { success: false, message: 'Cross-site form submission rejected.' },
    { status: 403, headers: { 'Cache-Control': 'private, no-store' } },
  )
}
