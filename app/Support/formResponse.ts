import site from '../../site.config'

const NON_DEFAULT_LOCALES = (site.i18n?.locales ?? ['en']).filter(
  locale => locale !== (site.i18n?.defaultLocale ?? 'en'),
)

function readHeader(request: unknown, name: string): string {
  const req = request as {
    header?: (key: string) => string | undefined
    headers?: { get?: (key: string) => string | null, [key: string]: unknown }
  } | null | undefined

  return String(
    req?.header?.(name)
    ?? req?.headers?.get?.(name)
    ?? req?.headers?.[name]
    ?? '',
  )
}

/**
 * Answering a form post the way the submitter asked to be answered.
 *
 * These endpoints are hit two ways: by `fetch` (which wants JSON) and by a
 * plain browser form submit (which wants to end up back on a page, not
 * staring at a JSON body). The distinguishing signal is the Accept header a
 * browser form sends: `text/html` first, and no `application/json`.
 */
export function wantsHtml(request: unknown): boolean {
  const accept = readHeader(request, 'accept').toLowerCase()
  if (!accept)
    return false

  return accept.includes('text/html') && !accept.includes('application/json')
}

/**
 * Derive the visitor's active locale prefix (`''`, `'/de'`, `'/nl'`) from the
 * submitting request's `Referer` path or locale cookie so server-rendered form
 * redirects keep German and Dutch farmers in their chosen language.
 */
export function localePrefixFromRequest(request: unknown): string {
  if (!request || NON_DEFAULT_LOCALES.length === 0)
    return ''

  const referer = readHeader(request, 'referer').trim()
  if (referer) {
    try {
      const pathname = new URL(referer).pathname
      for (const locale of NON_DEFAULT_LOCALES) {
        if (pathname === `/${locale}` || pathname.startsWith(`/${locale}/`))
          return `/${locale}`
      }
    }
    catch {}
  }

  const cookie = readHeader(request, 'cookie')
  if (cookie) {
    for (const part of cookie.split(';')) {
      const idx = part.indexOf('=')
      if (idx === -1)
        continue
      const key = part.slice(0, idx).trim()
      if (key !== 'locale' && key !== 'stx_locale')
        continue
      const val = part.slice(idx + 1).trim().toLowerCase()
      if (NON_DEFAULT_LOCALES.includes(val))
        return `/${val}`
    }
  }

  return ''
}

export function localizedLocation(location: string, request?: unknown): string {
  if (!request || !location.startsWith('/') || location.startsWith('//') || location.startsWith('/api/'))
    return location

  const prefix = localePrefixFromRequest(request)
  if (!prefix)
    return location

  if (location === prefix || location.startsWith(`${prefix}/`) || location.startsWith(`${prefix}?`) || location.startsWith(`${prefix}#`))
    return location

  return location === '/' ? `${prefix}/` : `${prefix}${location}`
}

/**
 * Normalize APP_URL (which may be a bare hostname like `openfarm.ing` in
 * production env) into an absolute https:// origin with no trailing slash.
 */
export function normalizedAppUrl(raw?: string | null): string {
  const clean = String(raw ?? '').trim().replace(/\/+$/, '')
  if (!clean)
    return 'https://openfarm.ing'
  if (/^https?:\/\//i.test(clean))
    return clean
  return `https://${clean}`
}

/**
 * 303 so the browser re-issues the follow-up as a GET: a refresh on the
 * result page must not repost the form. Always sets `Cache-Control: private, no-store`
 * and preserves the caller's locale prefix when `request` is passed.
 */
export function seeOther(location: string, request?: unknown): Response {
  return new Response(null, {
    status: 303,
    headers: {
      'Location': localizedLocation(location, request),
      'Cache-Control': 'private, no-store',
    },
  })
}
