/**
 * Open Farming Offline-First Field Service Worker.
 *
 * Separates immutable precached shell assets (`PRECACHE_NAME`) from bounded
 * runtime caches (`RUNTIME_CACHE`) so LRU trimming never evicts precached
 * fonts, manifest, or icons.
 *
 * Security & privacy guarantee:
 * - Strictly NEVER caches /api/* endpoints.
 * - Strictly NEVER caches authenticated, auth-flow, or tokenized routes
 *   (/dashboard, /account, /login, /register, /two-factor, /booked, /subscribed, /rescue),
 *   normalizing repeated slashes and mixed casing before checking.
 * - Strictly NEVER caches requests with Authorization headers or responses carrying
 *   Cache-Control: private/no-store/no-cache or Vary: Cookie/Authorization.
 * - Only intercepts GET requests on the same origin.
 */

const PRECACHE_NAME = 'openfarming-precache-v9'
const RUNTIME_CACHE = 'openfarming-runtime-v9'
const ACTIVE_CACHES = new Set([PRECACHE_NAME, RUNTIME_CACHE])
const MAX_RUNTIME_ENTRIES = 64
const PRECACHE_URLS = [
  '/manifest-en.webmanifest',
  '/manifest-de.webmanifest',
  '/manifest-nl.webmanifest',
  '/favicon.svg',
  '/icon-192.png',
  '/fonts/satoshi/Satoshi-Variable.e739aff9b4.woff2',
]

const OFFLINE_COPY = {
  en: {
    lang: 'en',
    title: 'Offline - Open Farming',
    kicker: 'Field offline',
    heading: 'No signal right now',
    body: 'This page has not been saved on this device yet. Reconnect to load it, or open a page you visited earlier.',
    retry: 'Try again',
    home: 'Return home',
    homeHref: '/',
  },
  de: {
    lang: 'de',
    title: 'Offline - Open Farming',
    kicker: 'Feld offline',
    heading: 'Gerade kein Empfang',
    body: 'Diese Seite wurde noch nicht auf diesem Gerät gespeichert. Stellen Sie die Verbindung wieder her oder öffnen Sie eine zuvor besuchte Seite.',
    retry: 'Erneut versuchen',
    home: 'Zur Startseite',
    homeHref: '/de',
  },
  nl: {
    lang: 'nl',
    title: 'Offline - Open Farming',
    kicker: 'Veld offline',
    heading: 'Geen bereik op dit moment',
    body: 'Deze pagina is nog niet op dit apparaat opgeslagen. Maak opnieuw verbinding of open een pagina die u eerder heeft bezocht.',
    retry: 'Opnieuw proberen',
    home: 'Naar startpagina',
    homeHref: '/nl',
  },
}

function detectLocale(pathname) {
  const norm = pathname.replace(/\/{2,}/g, '/').toLowerCase()
  if (norm === '/de' || norm.startsWith('/de/'))
    return 'de'
  if (norm === '/nl' || norm.startsWith('/nl/'))
    return 'nl'
  return 'en'
}

function renderOfflineHtml(locale) {
  const c = OFFLINE_COPY[locale] || OFFLINE_COPY.en
  return `<!DOCTYPE html>
<html lang="${c.lang}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <meta name="color-scheme" content="light dark">
  <title>${c.title}</title>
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
    <p class="kicker">${c.kicker}</p>
    <h1>${c.heading}</h1>
    <p>${c.body}</p>
    <div class="actions">
      <a class="primary" href="">${c.retry}</a>
      <a class="ghost" href="${c.homeHref}">${c.home}</a>
    </div>
  </main>
</body>
</html>`
}

function offlinePage(pathname) {
  return new Response(renderOfflineHtml(detectLocale(pathname)), {
    status: 503,
    headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' },
  })
}

/** One dropped connection is not being offline, so a page is asked for twice before saying so. */
async function fetchTwice(req) {
  try {
    return await fetch(req)
  }
  catch {
    await new Promise(resolve => setTimeout(resolve, 400))
    return fetch(req)
  }
}

async function trimRuntimeCache(cache) {
  try {
    const keys = await cache.keys()
    if (keys.length <= MAX_RUNTIME_ENTRIES)
      return
    const excess = keys.slice(0, keys.length - MAX_RUNTIME_ENTRIES)
    await Promise.all(excess.map(key => cache.delete(key)))
  }
  catch {}
}

const NEVER_CACHE_PREFIXES = [
  '/api/',
  '/dashboard',
  '/account',
  '/my-trees',
  '/emergency',
  '/login',
  '/logout',
  '/register',
  '/two-factor',
  '/booked',
  '/subscribed',
  '/rescue',
]

function isPrivatePath(pathname) {
  const normalized = pathname.replace(/\/{2,}/g, '/').toLowerCase()
  const clean = normalized.replace(/^\/(de|nl)(?=\/|$)/, '') || '/'
  return NEVER_CACHE_PREFIXES.some(prefix => clean.startsWith(prefix))
}

function isStaticAsset(pathname) {
  return /\.(?:css|js|woff2?|png|jpe?g|svg|webp|ico|webmanifest)$/i.test(pathname)
}

function isCacheablePublicResponse(req, response) {
  if (!response || !response.ok || response.type !== 'basic')
    return false
  if (req && req.headers && req.headers.has('authorization'))
    return false
  if (response.headers.has('set-cookie'))
    return false
  const cc = (response.headers.get('cache-control') || '').toLowerCase()
  if (cc.includes('private') || cc.includes('no-store') || cc.includes('no-cache'))
    return false
  const vary = (response.headers.get('vary') || '').toLowerCase()
  if (vary.includes('cookie') || vary.includes('authorization') || vary.trim() === '*')
    return false
  return true
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(PRECACHE_NAME)
      .then(cache => cache.addAll(PRECACHE_URLS).catch(() => {}))
      .then(() => self.skipWaiting()),
  )
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(key => !ACTIVE_CACHES.has(key)).map(key => caches.delete(key))))
      .then(() => self.clients.claim()),
  )
})

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'CLEAR_AUTH_CACHE') {
    event.waitUntil(caches.delete(RUNTIME_CACHE).catch(() => {}))
  }
})

/** Display Web Push notifications delivered via RFC 8292 VAPID + AES-128-GCM. */
self.addEventListener('push', (event) => {
  let payload = {
    title: 'Open Farming',
    body: 'New holding update available.',
    url: '/dashboard/notifications',
    tag: 'openfarming-alert',
    severity: 'info',
  }
  if (event.data) {
    try {
      const parsed = event.data.json()
      if (parsed && typeof parsed === 'object') {
        payload = {
          title: String(parsed.title || payload.title).slice(0, 140),
          body: String(parsed.body || payload.body).slice(0, 320),
          url: typeof parsed.url === 'string' && parsed.url.startsWith('/') && !parsed.url.startsWith('//') ? parsed.url : payload.url,
          tag: String(parsed.tag || payload.tag).slice(0, 64),
          severity: String(parsed.severity || payload.severity),
        }
      }
    }
    catch {
      const text = event.data.text()
      if (text)
        payload.body = String(text).slice(0, 320)
    }
  }
  const highPriority = payload.severity === 'critical' || payload.severity === 'high'
  event.waitUntil(
    Promise.all([
      self.registration.showNotification(payload.title, {
        body: payload.body,
        icon: '/icon-192.png',
        badge: '/favicon.svg',
        tag: payload.tag,
        requireInteraction: payload.severity === 'critical',
        ...(highPriority ? { vibrate: [180, 80, 180] } : {}),
        actions: [{ action: 'open', title: 'Open' }],
        data: { url: payload.url },
      }),
      typeof self.navigator !== 'undefined' && typeof self.navigator.setAppBadge === 'function'
        ? self.navigator.setAppBadge().catch(() => {})
        : Promise.resolve(),
    ]),
  )
})

/** Re-register automatically when the browser rotates a Web Push subscription endpoint. */
self.addEventListener('pushsubscriptionchange', (event) => {
  event.waitUntil((async () => {
    try {
      let appKey = event.oldSubscription && event.oldSubscription.options
        ? event.oldSubscription.options.applicationServerKey
        : null
      if (!appKey) {
        const keyRes = await fetch('/api/notifications/push/vapid-key', { credentials: 'same-origin' })
        if (!keyRes.ok)
          return
        const keyJson = await keyRes.json().catch(() => null)
        const pub = keyJson && typeof keyJson.publicKey === 'string' ? keyJson.publicKey : ''
        if (!pub)
          return
        const pad = '='.repeat((4 - (pub.length % 4)) % 4)
        const raw = atob((pub + pad).replace(/-/g, '+').replace(/_/g, '/'))
        const bytes = new Uint8Array(raw.length)
        for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i)
        appKey = bytes
      }
      const nextSub = await self.registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: appKey,
      })
      await fetch('/api/notifications/push/subscribe', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
        body: JSON.stringify({ subscription: nextSub.toJSON(), label: 'Rotated Browser Push' }),
      })
    }
    catch {}
  })())
})

/** Deep-link directly to the alert's console page (same-origin only) when clicked. */
self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const rawUrl = event.notification && event.notification.data && typeof event.notification.data.url === 'string'
    ? event.notification.data.url
    : '/dashboard/notifications'
  const safePath = rawUrl.startsWith('/') && !rawUrl.startsWith('//') ? rawUrl : '/dashboard/notifications'
  const targetUrl = new URL(safePath, self.location.origin).href

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
      for (const client of clients) {
        if (client.url.startsWith(self.location.origin) && 'focus' in client) {
          return client.navigate(targetUrl).catch(() => client).then(() => client.focus())
        }
      }
      if (self.clients.openWindow)
        return self.clients.openWindow(targetUrl)
      return undefined
    }),
  )
})

self.addEventListener('fetch', (event) => {
  const req = event.request
  if (req.method !== 'GET')
    return

  if (req.headers && req.headers.has('authorization'))
    return

  const url = new URL(req.url)
  if (url.origin !== self.location.origin)
    return

  // Strictly bypass cache for APIs and any authenticated or tokenized farmer views.
  // Opening such a page with no connection still says so in the visitor's
  // language; nothing of the page itself is ever kept.
  if (isPrivatePath(url.pathname)) {
    if (req.mode === 'navigate' && !url.pathname.toLowerCase().startsWith('/api/'))
      event.respondWith(fetchTwice(req).catch(() => offlinePage(url.pathname)))
    return
  }

  if (isStaticAsset(url.pathname)) {
    // Serve immutable precached assets first, then stale-while-revalidate in RUNTIME_CACHE.
    const revalidate = caches.match(req, { cacheName: PRECACHE_NAME }).then(async (precached) => {
      if (precached)
        return precached
      const cache = await caches.open(RUNTIME_CACHE)
      const cached = await cache.match(req)
      const networkPromise = fetch(req).then((response) => {
        if (isCacheablePublicResponse(req, response)) {
          return cache.put(req, response.clone())
            .then(() => trimRuntimeCache(cache))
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
        if (isCacheablePublicResponse(req, response)) {
          // Under waitUntil, or the browser may stop the worker once the page
          // is answered, before the offline copy is written.
          const copy = response.clone()
          event.waitUntil(caches.open(RUNTIME_CACHE)
            .then(cache => cache.put(req, copy).then(() => trimRuntimeCache(cache)))
            .catch(() => {}))
        }
        return response
      })
      .catch(async () => {
        const cached = await caches.match(req, { cacheName: RUNTIME_CACHE })
        if (cached)
          return cached
        const wantsHtml = (req.headers.get('accept') || '').includes('text/html')
        if (wantsHtml)
          return offlinePage(url.pathname)
        return new Response('Offline - reconnect to load this page.', {
          status: 503,
          headers: { 'Content-Type': 'text/plain; charset=utf-8' },
        })
      }),
  )
})
