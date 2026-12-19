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

const CACHE_NAME = 'openfarming-static-v4'
const MAX_CACHE_ENTRIES = 64
const PRECACHE_URLS = [
  '/manifest.webmanifest',
  '/favicon.svg',
  '/icon-192.png',
  '/fonts/satoshi/Satoshi-Variable.woff2',
]

const OFFLINE_HTML = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <meta name="color-scheme" content="light dark">
  <title>Offline - Open Farming</title>
  <style>
    :root { --bg: #f3f5ef; --panel: #fff; --line: #d5ddc9; --text: #10160d; --muted: #4c5745; --accent: #a84011; --ink: #fff; }
    @media (prefers-color-scheme: dark) { :root { --bg: #0c0f0b; --panel: #151a13; --line: #29321f; --text: #e9eee4; --muted: #a3b09a; --accent: #f0762f; --ink: #180a03; } }
    * { box-sizing: border-box; }
    body { margin: 0; min-height: 100svh; display: grid; place-items: center; padding: 1.5rem; background: var(--bg); color: var(--text); font: 450 1rem/1.6 system-ui, -apple-system, sans-serif; }
    main { max-width: 28rem; width: 100%; padding: 1.75rem; background: var(--panel); border: 1px solid var(--line); border-radius: 10px; }
    .kicker { margin: 0; font: 700 0.72rem/1 ui-monospace, SFMono-Regular, monospace; letter-spacing: 0.12em; text-transform: uppercase; color: var(--accent); }
    h1 { margin: 0.65rem 0 0; font-size: 1.5rem; line-height: 1.15; letter-spacing: -0.02em; }
    p { margin: 0.75rem 0 0; color: var(--muted); font-size: 0.94rem; }
    .actions { display: flex; flex-wrap: wrap; gap: 0.65rem; margin-top: 1.4rem; }
    a { display: inline-flex; align-items: center; justify-content: center; min-height: 2.6rem; padding: 0.55rem 1rem; border-radius: 10px; font-weight: 600; font-size: 0.9rem; text-decoration: none; }
    .primary { background: var(--accent); color: var(--ink); }
    .ghost { border: 1px solid var(--line); color: var(--text); }
  </style>
</head>
<body>
  <main>
    <p class="kicker">Field offline</p>
    <h1>No signal right now</h1>
    <p>This page has not been saved on this device yet. Reconnect to load it, or open a page you visited earlier.</p>
    <div class="actions">
      <a class="primary" href="">Try again</a>
      <a class="ghost" href="/">Return home</a>
    </div>
  </main>
</body>
</html>`

async function trimCache(cache) {
  try {
    const keys = await cache.keys()
    if (keys.length <= MAX_CACHE_ENTRIES)
      return
    const excess = keys.slice(0, keys.length - MAX_CACHE_ENTRIES)
    await Promise.all(excess.map(key => cache.delete(key)))
  }
  catch {}
}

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
        if (isCacheablePublicResponse(response)) {
          return cache.put(req, response.clone())
            .then(() => trimCache(cache))
            .then(() => response)
        }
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
          caches.open(CACHE_NAME)
            .then(cache => cache.put(req, copy).then(() => trimCache(cache)))
            .catch(() => {})
        }
        return response
      })
      .catch(async () => {
        const cached = await caches.match(req)
        if (cached)
          return cached
        const wantsHtml = (req.headers.get('accept') || '').includes('text/html')
        if (wantsHtml) {
          return new Response(OFFLINE_HTML, {
            status: 503,
            headers: { 'Content-Type': 'text/html; charset=utf-8' },
          })
        }
        return new Response('Offline - reconnect to load this page.', {
          status: 503,
          headers: { 'Content-Type': 'text/plain; charset=utf-8' },
        })
      }),
  )
})
