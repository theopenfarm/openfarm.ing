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
    const target = name.toLowerCase()
    for (const [k, v] of Object.entries(req.headers)) {
      if (k.toLowerCase() === target && v !== undefined && v !== null)
        return String(v)
    }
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
    return new URL(withScheme).origin.toLowerCase()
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
      const labels = parsed.hostname.split('.')
      // Only add www. sibling for apex domains (2 labels, non-IP)
      if (!parsed.hostname.startsWith('www.') && labels.length === 2 && !/^\d+$/.test(labels[1]!))
        origins.add(`${parsed.protocol}//www.${parsed.host}`.toLowerCase())
    }
    catch {
      // Not a URL: nothing to derive a www address from.
    }
  }

  const prod = isProduction()
  if (!prod && request.url) {
    try {
      const parsed = new URL(request.url)
      origins.add(parsed.origin.toLowerCase())
    }
    catch {
      // An unreadable address allows no origin.
    }
  }

  // Never trust incoming Host headers in production: pin strictly to config.app.url.
  if (!prod) {
    const host = readHeader(request, 'host')?.trim().toLowerCase()
    if (host) {
      origins.add(`https://${host}`)
      origins.add(`http://${host}`)
    }
    // In local dev the stx frontend server proxies /api/* to the loopback API
    // port, so the browser's Origin carries the frontend port while the API
    // sees its own port in request.url and Host.
    const frontendPort = Number(env.PORT || config.ports?.frontend || 3000)
    if (Number.isSafeInteger(frontendPort) && frontendPort > 0) {
      origins.add(`http://localhost:${frontendPort}`)
      origins.add(`http://127.0.0.1:${frontendPort}`)
    }
  }

  return origins
}

export function isSameOriginRequest(request: { headers?: Headers, url?: string, method?: string } | null | undefined): boolean {
  if (!hasReadableHeaders(request))
    return false

  const fetchSite = readHeader(request, 'sec-fetch-site')?.trim().toLowerCase()
  if (fetchSite && fetchSite !== 'same-origin' && fetchSite !== 'none')
    return false

  const origins = allowedOrigins(request!)
  const origin = readHeader(request, 'origin')?.trim()
  if (origin) {
    if (origin.toLowerCase() === 'null')
      return false
    const normOrigin = origin.replace(/\/+$/, '').toLowerCase()
    return origins.has(normOrigin)
  }

  const referer = readHeader(request, 'referer')?.trim()
  if (referer) {
    try {
      return origins.has(new URL(referer).origin.toLowerCase())
    }
    catch {
      return false
    }
  }

  const hasCookie = Boolean(readHeader(request, 'cookie')?.trim())
  // Never let an unverified Authorization header bypass same-origin CSRF checks when a Cookie header is present.
  if (hasCookie && fetchSite !== 'same-origin')
    return false

  return true
}

export function sameOriginRejection(): Response {
  return Response.json(
    { success: false, message: 'Cross-site form submission rejected.' },
    { status: 403, headers: { 'Cache-Control': 'private, no-store' } },
  )
}
