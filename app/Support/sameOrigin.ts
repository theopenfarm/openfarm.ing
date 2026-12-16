import { config } from '@stacksjs/config'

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
  if (appOrigin)
    origins.add(appOrigin)

  if (request.url) {
    try {
      origins.add(new URL(request.url).origin)
    }
    catch {}
  }

  const host = request.headers?.get?.('host')?.trim()
  if (host) {
    const forwardedProto = request.headers?.get?.('x-forwarded-proto')?.split(',')[0]?.trim()
    if (forwardedProto === 'http' || forwardedProto === 'https') {
      origins.add(`${forwardedProto}://${host}`)
    }
    else {
      origins.add(`https://${host}`)
      origins.add(`http://${host}`)
    }
  }

  return origins
}

/**
 * Fetch-Metadata + Origin CSRF guard for cookie-authenticated form POSTs.
 *
 * Browsers always attach `Origin` and `Sec-Fetch-Site` on cross-site POSTs.
 * Requests without either header (non-browser API clients or local tests) pass
 * through; cross-site browser requests are rejected with HTTP 403.
 */
export function isSameOriginRequest(request: { headers?: Headers, url?: string } | null | undefined): boolean {
  const headers = request?.headers
  if (!headers || typeof headers.get !== 'function')
    return true

  const fetchSite = headers.get('sec-fetch-site')?.trim().toLowerCase()
  if (fetchSite && fetchSite !== 'same-origin' && fetchSite !== 'none')
    return false

  const origins = allowedOrigins(request!)
  const origin = headers.get('origin')?.trim()
  if (origin) {
    if (origin === 'null')
      return false
    return origins.has(origin)
  }

  const referer = headers.get('referer')?.trim()
  if (referer) {
    try {
      return origins.has(new URL(referer).origin)
    }
    catch {
      return false
    }
  }

  return true
}

export function sameOriginRejection(): Response {
  return Response.json(
    { success: false, message: 'Cross-site form submission rejected.' },
    { status: 403, headers: { 'Cache-Control': 'no-store' } },
  )
}
