/**
 * Open Farming Offline-First Field Service Worker.
 *
 * Caches static assets (versioned CSS, variable fonts, icons, manifest) and
 * anonymous public pages for reliable field viewing on patchy rural LTE/3G.
 *
 * Security & privacy guarantee:
 * - Strictly NEVER caches /api/* endpoints.
 * - Strictly NEVER caches authenticated, auth-flow, or tokenized routes
 *   (/dashboard, /account, /login, /register, /booked, /subscribed, /rescue).
 * - Strictly NEVER caches responses with Set-Cookie or Cache-Control: private/no-store.
 * - Only intercepts GET requests on the same origin.
 */

const CACHE_NAME = 'openfarming-static-v3'
const PRECACHE_URLS = [
  '/manifest.webmanifest',
  '/icon-192.png',
  '/fonts/satoshi/Satoshi-Variable.woff2',
]

const NEVER_CACHE_PREFIXES = [
  '/api/',
  '/dashboard',
  '/account',
  '/login',
  '/logout',
  '/register',
  '/two-factor',
  '/booked',
  '/subscribed',
  '/rescue',
]

function isPrivatePath(pathname) {
  const clean = pathname.replace(/^\/(de|nl)(?=\/|$)/, '') || '/'
  return NEVER_CACHE_PREFIXES.some(prefix => clean.startsWith(prefix))
}

function isStaticAsset(pathname) {
  return /\.(?:css|js|woff2?|png|jpe?g|svg|webp|ico|webmanifest)$/i.test(pathname)
}

function isCacheablePublicResponse(response) {
  if (!response || !response.ok || response.type !== 'basic')
    return false
  if (response.headers.has('set-cookie'))
    return false
  const cc = (response.headers.get('cache-control') || '').toLowerCase()
  if (cc.includes('private') || cc.includes('no-store'))
    return false
  return true
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then(cache => cache.addAll(PRECACHE_URLS).catch(() => {}))
      .then(() => self.skipWaiting()),
  )
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(key => key !== CACHE_NAME).map(key => caches.delete(key))))
      .then(() => self.clients.claim()),
  )
})

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'CLEAR_AUTH_CACHE') {
    event.waitUntil(caches.delete(CACHE_NAME).catch(() => {}))
  }
})

self.addEventListener('fetch', (event) => {
  const req = event.request
  if (req.method !== 'GET')
    return

  const url = new URL(req.url)
  if (url.origin !== self.location.origin)
    return

  // Strictly bypass cache for APIs and any authenticated or tokenized farmer views.
  if (isPrivatePath(url.pathname))
    return

  if (isStaticAsset(url.pathname)) {
    // Stale-while-revalidate for static assets and fonts with safe offline fallback.
    const revalidate = caches.open(CACHE_NAME).then(async (cache) => {
      const cached = await cache.match(req)
      const networkPromise = fetch(req).then((response) => {
        if (isCacheablePublicResponse(response))
          return cache.put(req, response.clone()).then(() => response)
        return response
      }).catch(() => cached || new Response('Offline asset unavailable.', {
        status: 503,
        headers: { 'Content-Type': 'text/plain; charset=utf-8' },
      }))
      if (cached) {
        event.waitUntil(networkPromise.catch(() => {}))
        return cached
      }
      return networkPromise
    })
    event.respondWith(revalidate)
    return
  }

  // Network-first with offline cache fallback for strictly public anonymous pages.
  event.respondWith(
    fetch(req)
      .then((response) => {
        if (isCacheablePublicResponse(response)) {
          const copy = response.clone()
          caches.open(CACHE_NAME).then(cache => cache.put(req, copy)).catch(() => {})
        }
        return response
      })
      .catch(async () => {
        const cached = await caches.match(req)
        return cached || new Response('Offline - reconnect to load this page.', {
          status: 503,
          headers: { 'Content-Type': 'text/plain; charset=utf-8' },
        })
      }),
  )
})
