import { describe, expect, it } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const SOURCE = readFileSync(join(import.meta.dir, '../../public/sw.js'), 'utf8')
const ORIGIN = 'https://openfarm.ing'

type Network = (request: Request) => Promise<Response>

/**
 * public/sw.js running in a stand-in for its worker scope: in-memory caches
 * and a scripted network.
 *
 * As in a browser, the worker lives only as long as the promises it hands to
 * `respondWith` and `waitUntil`: `settle()` waits for those and nothing else.
 * Cache writes and network answers land a task later, as real I/O does, so
 * work the worker starts without handing it over has not happened when the
 * test looks, exactly as a browser that stopped the worker would leave it.
 */
function loadWorker() {
  const listeners = new Map<string, (event: any) => void>()
  const stores = new Map<string, Map<string, Response>>()
  const pending = new Set<Promise<unknown>>()
  const requests: string[] = []
  let network: Network = async () => {
    throw new TypeError('offline')
  }

  const later = <T>(work: () => T | Promise<T>): Promise<T> => new Promise<T>((resolve, reject) => setTimeout(() => Promise.resolve().then(work).then(resolve, reject), 0))
  const track = <T>(promise: Promise<T>): Promise<T> => {
    pending.add(promise)
    promise.then(() => pending.delete(promise), () => pending.delete(promise))
    return promise
  }
  const keyOf = (request: Request | string) => typeof request === 'string' ? new URL(request, ORIGIN).href : request.url
  const store = (name: string) => {
    let entries = stores.get(name)
    if (!entries)
      stores.set(name, entries = new Map())
    const cache = {
      match: async (request: Request | string) => entries!.get(keyOf(request))?.clone(),
      put: (request: Request | string, response: Response) => later(() => void entries!.set(keyOf(request), response)),
      keys: async () => [...entries!.keys()].map(url => new Request(url)),
      delete: async (request: Request | string) => entries!.delete(keyOf(request)),
      addAll: async (urls: string[]) => {
        for (const url of urls)
          entries!.set(keyOf(url), basic(new Response(url)))
      },
    }
    return cache
  }
  const caches = {
    open: async (name: string) => store(name),
    keys: async () => [...stores.keys()],
    delete: (name: string) => later(() => stores.delete(name)),
    match: async (request: Request, options: { cacheName?: string } = {}) => {
      const names = options.cacheName ? [options.cacheName] : [...stores.keys()]
      for (const name of names) {
        const hit = stores.get(name)?.get(keyOf(request))
        if (hit)
          return hit.clone()
      }
      return undefined
    },
  }
  const scope = {
    addEventListener: (type: string, handler: (event: any) => void) => listeners.set(type, handler),
    location: new URL(ORIGIN),
    skipWaiting: async () => {},
    clients: { claim: async () => {} },
  }
  const fetchThroughNetwork = (request: Request) => {
    requests.push(new URL(request.url).pathname)
    return later(() => network(request))
  }
  // eslint-disable-next-line no-new-func
  new Function('self', 'caches', 'fetch', SOURCE)(scope, caches, fetchThroughNetwork)

  async function settle(): Promise<void> {
    while (pending.size > 0)
      await Promise.allSettled([...pending])
  }

  return {
    stores,
    requests,
    settle,
    online(answer: Network) {
      network = answer
    },
    offline() {
      network = async () => {
        throw new TypeError('offline')
      }
    },
    /** Dispatches a fetch; the response the worker chose, or null if it let the browser handle it. */
    async fetch(path: string, init: Omit<RequestInit, 'mode'> & { origin?: string, mode?: string } = {}): Promise<Response | null> {
      let responded = null as Promise<Response> | null
      listeners.get('fetch')!({
        // Only a browser can make a request that opens a page.
        request: Object.defineProperty(new Request(`${init.origin ?? ORIGIN}${path}`, { ...init, mode: undefined }), 'mode', { value: init.mode ?? 'cors' }),
        respondWith: (response: Promise<Response>) => {
          responded = response
        },
        waitUntil: (promise: Promise<unknown>) => track(promise),
      })
      const response: Response | null = responded ? await track<Response>(responded) : null
      await settle()
      return response
    },
    async lifecycle(type: 'install' | 'activate') {
      listeners.get(type)!({ waitUntil: (promise: Promise<unknown>) => track(promise) })
      await settle()
    },
    async message(data: unknown) {
      listeners.get('message')!({ data, waitUntil: (promise: Promise<unknown>) => track(promise) })
      await settle()
    },
  }
}

/** A same-origin network response, which is what the worker is allowed to store. */
function basic(response: Response): Response {
  Object.defineProperty(response, 'type', { value: 'basic' })
  return response
}
const PRECACHE_NAME = /const PRECACHE_NAME = '([^']+)'/.exec(SOURCE)![1]!
const RUNTIME_CACHE = /const RUNTIME_CACHE = '([^']+)'/.exec(SOURCE)![1]!
const page = (body: string, headers: Record<string, string> = {}) => async () => basic(new Response(body, { headers: { 'Content-Type': 'text/html', ...headers } }))
const runtime = (worker: ReturnType<typeof loadWorker>) => [...(worker.stores.get(RUNTIME_CACHE)?.keys() ?? [])].map(url => new URL(url).pathname)

describe('service worker', () => {
  it('leaves private, signed-in and token routes, API calls, writes and other sites to the browser', async () => {
    const worker = loadWorker()
    worker.online(page('private'))
    for (const path of ['/api/fields', '/dashboard', '/de/Account', '/my-trees', '/emergency/pass-1', '//login', '/register', '/two-factor', '/booked', '/subscribed', '/rescue/abc', '/nl/dashboard/fields'])
      expect(await worker.fetch(path), path).toBeNull()
    expect(await worker.fetch('/pricing', { method: 'POST', body: 'x' })).toBeNull()
    expect(await worker.fetch('/pricing', { headers: { Authorization: 'Bearer t' } })).toBeNull()
    expect(await worker.fetch('/pricing', { origin: 'https://elsewhere.example' })).toBeNull()
    expect(worker.requests).toEqual([])
  })

  it('says the visitor is offline on a private page too, and keeps nothing of it', async () => {
    const worker = loadWorker()
    const open = (path: string) => worker.fetch(path, { mode: 'navigate', headers: { Accept: 'text/html' } })
    worker.online(page('herds of one farmer'))
    expect(await (await open('/dashboard/herding'))!.text()).toBe('herds of one farmer')
    worker.offline()
    const offline = (await open('/de/dashboard/herding'))!
    expect(offline.status).toBe(503)
    expect(offline.headers.get('Cache-Control')).toBe('no-store')
    const text = await offline.text()
    expect(text).toContain('lang="de"')
    expect(text).not.toContain('herds of one farmer')
    expect(runtime(worker)).toEqual([])
    // A download or an API address opened in a tab is the browser's to report.
    expect(await open('/api/account/export')).toBeNull()
  })

  it('opens a private page all the same when only one connection was dropped', async () => {
    const worker = loadWorker()
    let asked = 0
    worker.online(async () => {
      if (asked++ === 0)
        throw new TypeError('connection reset')
      return basic(new Response('seasons'))
    })
    const opened = (await worker.fetch('/dashboard/seasons', { mode: 'navigate' }))!
    expect([opened.status, await opened.text(), asked]).toEqual([200, 'seasons', 2])
  })

  it('keeps a public page for offline use and serves it when the network is gone', async () => {
    const worker = loadWorker()
    worker.online(page('pricing', { 'Cache-Control': 'public, max-age=60' }))
    expect(await (await worker.fetch('/pricing', { headers: { Accept: 'text/html' } }))!.text()).toBe('pricing')
    expect(runtime(worker)).toEqual(['/pricing'])
    worker.offline()
    expect(await (await worker.fetch('/pricing', { headers: { Accept: 'text/html' } }))!.text()).toBe('pricing')
  })

  it('never keeps a response meant for one visitor, and shows the offline page in the page\'s language', async () => {
    const personal: Array<Record<string, string>> = [{ 'Cache-Control': 'private' }, { 'Cache-Control': 'no-store' }, { 'Set-Cookie': 'session=1' }, { Vary: 'Cookie' }, { Vary: '*' }]
    for (const headers of personal) {
      const worker = loadWorker()
      worker.online(page('mine', headers))
      expect(await (await worker.fetch('/de/pricing', { headers: { Accept: 'text/html' } }))!.text()).toBe('mine')
      expect(runtime(worker), JSON.stringify(headers)).toEqual([])
      worker.offline()
      const offline = (await worker.fetch('/de/pricing', { headers: { Accept: 'text/html' } }))!
      expect(offline.status).toBe(503)
      expect(await offline.text()).toContain('Gerade kein Empfang')
    }
  })

  it('serves a stored asset at once and refreshes it in the background', async () => {
    const worker = loadWorker()
    worker.online(async () => basic(new Response('v1', { headers: { 'Content-Type': 'text/css' } })))
    expect(await (await worker.fetch('/site.css'))!.text()).toBe('v1')
    worker.online(async () => basic(new Response('v2', { headers: { 'Content-Type': 'text/css' } })))
    expect(await (await worker.fetch('/site.css'))!.text()).toBe('v1')
    // The refresh ran under waitUntil, so the next visit gets the new copy.
    expect(await (await worker.fetch('/site.css'))!.text()).toBe('v2')
    expect(worker.requests).toEqual(['/site.css', '/site.css', '/site.css'])
  })

  it('drops the pages it kept when the farmer signs out, and old versions on activation', async () => {
    const worker = loadWorker()
    await worker.lifecycle('install')
    worker.stores.set('openfarming-runtime-v6', new Map())
    worker.online(page('pricing'))
    await worker.fetch('/pricing')
    expect(runtime(worker)).toEqual(['/pricing'])
    await worker.message({ type: 'CLEAR_AUTH_CACHE' })
    expect(worker.stores.has(RUNTIME_CACHE)).toBe(false)
    expect(worker.stores.get(PRECACHE_NAME)?.size).toBeGreaterThan(0)
    await worker.lifecycle('activate')
    expect([...worker.stores.keys()]).toEqual([PRECACHE_NAME])
  })
})
