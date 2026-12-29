import site from '../../site.config'
import { pageLocale, siteLocale } from './translations'

const NON_DEFAULT_LOCALES = (site.i18n?.locales ?? ['en']).filter(
  locale => locale !== (site.i18n?.defaultLocale ?? 'en'),
)

function readHeader(request: unknown, name: string): string {
  const req = request as {
    header?: (key: string) => string | undefined
    headers?: Headers | Record<string, unknown> | null
  } | null | undefined

  if (!req) return ''
  if (typeof req.header === 'function') {
    const val = req.header(name)
    if (val !== undefined && val !== null) return String(val)
  }
  const headers = req.headers
  if (!headers) return ''
  if (typeof (headers as Headers).get === 'function') {
    return String((headers as Headers).get(name) ?? '')
  }
  const target = name.toLowerCase()
  for (const [key, value] of Object.entries(headers as Record<string, unknown>)) {
    if (key.toLowerCase() === target && value !== undefined && value !== null) {
      return String(value)
    }
  }
  return ''
}

function acceptQuality(acceptHeader: string, mediaType: string): number {
  const target = mediaType.toLowerCase()
  let best = -1
  for (const rawPart of acceptHeader.split(',')) {
    const segments = rawPart.split(';').map(s => s.trim().toLowerCase()).filter(Boolean)
    if (segments.length === 0 || segments[0] !== target) continue
    let q = 1
    for (let i = 1; i < segments.length; i++) {
      const m = /^q=(?:0(?:\.\d{1,3})?|1(?:\.0{1,3})?)$/.exec(segments[i]!)
      if (m) q = Number(segments[i]!.slice(2))
    }
    if (q > best) best = q
  }
  return best
}

/**
 * Answering a form post the way the submitter asked to be answered.
 * Respects case-insensitive headers and RFC 9110 `Accept` quality weights (`q=`).
 */
export function wantsHtml(request: unknown): boolean {
  const accept = readHeader(request, 'accept').trim()
  if (!accept)
    return false

  const htmlQ = acceptQuality(accept, 'text/html')
  if (htmlQ <= 0)
    return false

  const jsonQ = acceptQuality(accept, 'application/json')
  if (jsonQ < 0)
    return true
  return htmlQ > jsonQ
}

function trustedOriginsForRequest(request: unknown): Set<string> {
  const origins = new Set<string>()
  const appOrigin = normalizedAppUrl(process.env.APP_URL)
  try {
    origins.add(new URL(appOrigin).origin.toLowerCase())
  }
  catch {
    // An APP_URL that is no address adds no trusted origin.
  }
  const reqUrl = (request as { url?: unknown } | null | undefined)?.url
  if (typeof reqUrl === 'string' && /^https?:\/\//i.test(reqUrl)) {
    try {
      origins.add(new URL(reqUrl).origin.toLowerCase())
    }
    catch {
      // Nor does a request without a usable address.
    }
  }
  return origins
}

/**
 * Derive the visitor's active locale prefix (`''`, `'/de'`, `'/nl'`) from a
 * same-origin `Referer` path or locale cookie so server-rendered form
 * redirects keep German and Dutch farmers in their chosen language without
 * permitting cross-origin Referer spoofing.
 */
export function localePrefixFromRequest(request: unknown): string {
  if (!request || NON_DEFAULT_LOCALES.length === 0)
    return ''

  const referer = readHeader(request, 'referer').trim()
  if (referer) {
    try {
      const parsed = new URL(referer)
      const trusted = trustedOriginsForRequest(request)
      if (trusted.size > 0 && trusted.has(parsed.origin.toLowerCase())) {
        const pathname = parsed.pathname
        for (const locale of NON_DEFAULT_LOCALES) {
          if (pathname === `/${locale}` || pathname.startsWith(`/${locale}/`))
            return `/${locale}`
        }
      }
    }
    catch {
      // A Referer that is no address says nothing about the language.
    }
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

export function isSafeRelativeRedirectPath(location: string): boolean {
  if (typeof location !== 'string' || !location.startsWith('/'))
    return false
  if (location.startsWith('//') || location.startsWith('/\\'))
    return false
  // eslint-disable-next-line no-control-regex
  if (/[\x00-\x1F\x7F\\]/.test(location))
    return false
  return true
}

/**
 * The page a visitor was headed for before signing in (`next`), or '' when it
 * is missing, leads to another site, or is the API. The language is left off:
 * the sign-in page they use decides it.
 */
export function signInTarget(raw: unknown): string {
  const next = String(raw ?? '').trim()
  if (!isSafeRelativeRedirectPath(next))
    return ''
  const path = NON_DEFAULT_LOCALES.reduce((rest, locale) => rest === `/${locale}` ? '/' : rest.startsWith(`/${locale}/`) ? rest.slice(locale.length + 1) : rest, next)
  return isSafeRelativeRedirectPath(path) && !path.startsWith('/api/') ? path : ''
}

/** The sign-in page, saying why it is shown and keeping where the visitor was headed. */
export function signInPage(next: string, reason = ''): string {
  const params = new URLSearchParams()
  if (reason)
    params.set('e', reason)
  if (next && next !== '/dashboard')
    params.set('next', next)
  const query = params.toString()
  return query ? `/login?${query}` : '/login'
}

/** The page to create an account on, keeping where the visitor was headed. */
export function signUpPage(next: string, reason = ''): string {
  return signInPage(next, reason).replace('/login', '/register')
}

/** The sign-in page for a visitor on `url` who has to sign in to see it, leaving off one-time notices. */
export function signInPageFor(url: string): string {
  let here: URL
  try {
    here = new URL(url, normalizedAppUrl(process.env.APP_URL))
  }
  catch {
    return signInPage('')
  }
  for (const once of ['e', 'ok', 'reveal'])
    here.searchParams.delete(once)
  return signInPage(signInTarget(`${here.pathname}${here.search}`))
}

/** The page where somebody replaces a password chosen for them, keeping where they were headed. */
export function passwordChangePage(next: string): string {
  return next && next !== '/dashboard' ? `/password/change?next=${encodeURIComponent(next)}` : '/password/change'
}

/** Where a page being rendered sends its visitor instead: `location` in the page's own language. */
export function pageLocation(location: string): string {
  const locale = pageLocale()
  return withLocalePrefix(location, locale === 'en' ? '' : `/${locale}`)
}

export function localizedLocation(location: string, request?: unknown): string {
  if (!isSafeRelativeRedirectPath(location))
    return '/'
  if (!request || location.startsWith('/api/'))
    return location

  return withLocalePrefix(location, localePrefixFromRequest(request))
}

/** A safe relative location under a locale prefix (`''`, `'/de'`, `'/nl'`), unless it already has one. */
export function withLocalePrefix(location: string, prefix: string): string {
  if (!isSafeRelativeRedirectPath(location))
    return '/'
  if (!prefix || location.startsWith('/api/'))
    return location

  if (location === prefix || location.startsWith(`${prefix}/`) || location.startsWith(`${prefix}?`) || location.startsWith(`${prefix}#`))
    return location

  return location === '/' ? `${prefix}/` : `${prefix}${location}`
}

/**
 * Append `?farm=<id>` or `&farm=<id>` to a safe relative redirect location so
 * multi-holding farmers stay on their active holding across form submissions.
 */
export function withFarmQuery(location: string, farmId?: number | null): string {
  if (!isSafeRelativeRedirectPath(location))
    return '/'
  if (!farmId || !Number.isSafeInteger(farmId) || farmId <= 0)
    return location
  const [beforeHash, hash] = location.split('#')
  const [pathname, query] = beforeHash!.split('?')
  const params = new URLSearchParams(query ?? '')
  params.set('farm', String(farmId))
  const qs = params.toString()
  return `${pathname}${qs ? `?${qs}` : ''}${hash ? `#${hash}` : ''}`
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

/**
 * `seeOther` for a link opened from an email: `?lang=` on the link is the
 * language of the email, for a browser that has not used the site yet.
 */
export function mailLinkRedirect(request: RequestInstance): (location: string) => Response {
  const mailed = siteLocale(request.get('lang'))
  const prefix = mailed === 'en' ? localePrefixFromRequest(request) : `/${mailed}`
  return location => seeOther(withLocalePrefix(location, prefix))
}

/** The records of the sustainability page could not be read or written: a form goes back to that page, which says so. */
export function recordsUnavailable(request: RequestInstance, scoped: { farmId: number, headers: Record<string, string> }, message: string): Response {
  return wantsHtml(request)
    ? seeOther(`/dashboard/sustainability?farm=${scoped.farmId}&e=unavailable`, request)
    : Response.json({ ok: false, message }, { status: 503, headers: scoped.headers })
}
