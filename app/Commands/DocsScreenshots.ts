import type { CLI } from '@stacksjs/types'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import nodePath from 'node:path'
import process from 'node:process'
import { log } from '@stacksjs/cli'
import { ExitCode } from '@stacksjs/types'

/**
 * `buddy docs:shots` - photograph the running site for the documentation.
 *
 * Not `docs:screenshots`: that name belongs to the framework's config-driven
 * capture, which writes PNG into a folder per screen, and buddy runs its
 * built-in over an app command of the same name. These pictures are WebP
 * frames chosen and framed by hand for the guide, so they keep their own
 * command.
 *
 * The docs describe an interface, and prose alone makes a reader guess at what
 * they will actually see. These are the pictures, and they are captured rather
 * than curated so they cannot quietly drift from the product: re-run this after
 * a change to the views and the documentation is current again.
 *
 * Headless Chrome over the DevTools Protocol, not a browser-testing library:
 * the whole job is navigate, scroll, shutter, and a dependency that ships a
 * second browser to do that is a large thing to carry for eighteen images.
 *
 * It signs itself in, because half the interface is behind one. Point it at a
 * throwaway account on a development database, never at production: the
 * dashboard shots contain whatever that account can see.
 *
 *   APP_DEBUG=false buddy serve --port 3311   # in one terminal, with the API running
 *   DOCS_SCREENSHOT_PASSWORD='…' buddy docs:shots --email demo@openfarm.ing
 *
 * The password is read from the environment, not a flag, so it stays out of
 * the process list and the shell history.
 *
 * Output is WebP at 2x, which is sharp on a retina display and about 100 kB a
 * frame. They live in `docs/public/`, which bunpress copies to the site root,
 * so a page references one as `/screenshots/<name>.webp`.
 */

/** Where Chrome usually is. `--chrome` overrides it. */
const CHROME_CANDIDATES = [
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
]

interface Shot {
  /** File name, without the extension. */
  name: string
  path: string
  /**
   * Frame the page on a section: the heading, or the figure whose caption,
   * starts with this text, brought up under the fixed header. A heading
   * rather than a pixel offset, because an offset silently frames the wrong
   * thing once the page above it changes, and a missing heading fails loudly.
   */
  anchor?: string
  /** Taller frame for a page whose point needs the room. */
  height?: number
  /** Needs a signed-in session. */
  auth?: boolean
}

/**
 * What the documentation shows, in the order the interface is met.
 *
 * Adding a page here is what puts it in the docs: the file lands in
 * `docs/public/screenshots/` and a page references it. Nothing scans this list
 * to generate markdown, because a caption is worth writing by hand.
 */
const SHOTS: Shot[] = [
  { name: 'home', path: '/' },
  { name: 'home-proof', path: '/', anchor: 'Scan the block. Mark the problem. Treat the marks.' },
  { name: 'features', path: '/features' },
  { name: 'feature-detail', path: '/features/targeted-weed-control' },
  { name: 'feature-detail-steps', path: '/features/targeted-weed-control', anchor: 'How the flight runs' },
  { name: 'feature-intruder-detection', path: '/features/intruder-detection' },
  { name: 'playground-herding', path: '/playground/herding' },
  { name: 'use-cases', path: '/use-cases' },
  { name: 'use-case-detail', path: '/use-cases/vineyards' },
  { name: 'use-case-season', path: '/use-cases/vineyards', anchor: 'The flight calendar across a season' },
  { name: 'field-report', path: '/field-report' },
  { name: 'field-report-map', path: '/field-report', anchor: 'What the prescription asks for' },
  { name: 'field-report-findings', path: '/field-report', anchor: 'Read it yourself' },
  { name: 'how-it-works', path: '/how-it-works', anchor: 'Fly' },
  { name: 'pricing', path: '/pricing' },
  { name: 'contact', path: '/contact' },
  { name: 'login', path: '/login' },
  { name: 'dashboard', path: '/dashboard', auth: true },
  { name: 'dashboard-capabilities', path: '/dashboard/capabilities', auth: true },
  { name: 'dashboard-flights', path: '/dashboard/flights', auth: true },
  { name: 'dashboard-detections', path: '/dashboard/detections', auth: true },
  { name: 'dashboard-herding', path: '/dashboard/herding', auth: true },
  { name: 'dashboard-planning', path: '/dashboard/planning', auth: true },
  { name: 'dashboard-surveys', path: '/dashboard/surveys', auth: true },
  { name: 'account', path: '/account', auth: true },
]

interface Options {
  base?: string
  out?: string
  email?: string
  chrome?: string
  width?: number
  height?: number
}

export default function (cli: CLI) {
  cli
    .command('docs:shots', 'Photograph the running site for the documentation')
    .option('--base <url>', 'Where the site is serving', { default: 'http://localhost:3311' })
    .option('--out <dir>', 'Where the images land', { default: 'docs/public/screenshots' })
    .option('--email <address>', 'Account for the signed-in pages', { default: 'demo@openfarm.ing' })
    .option('--chrome <path>', 'Chrome binary, when it is not where it usually is')
    .option('--width <px>', 'Viewport width', { default: 1280 })
    .option('--height <px>', 'Viewport height', { default: 800 })
    .example('DOCS_SCREENSHOT_PASSWORD="…" buddy docs:shots')
    .action(async (options?: Options) => {
      try {
        const { written, skipped } = await capture(options ?? {})
        if (skipped.length > 0) {
          // A partial set is not a set: the docs would mix new frames with
          // stale ones, so a skipped shot fails the run after the rest land.
          log.error(`Captured ${written} screenshots; ${skipped.length} could not be taken: ${skipped.join(', ')}.`)
          await log.flush()
          process.exit(ExitCode.FatalError)
        }
        log.success(`Captured ${written} screenshots.`)
      }
      catch (error) {
        log.error(`Could not capture the screenshots: ${error instanceof Error ? error.message : String(error)}`)
        await log.flush()
        process.exit(ExitCode.FatalError)
      }

      await log.flush()
      process.exit(ExitCode.Success)
    })
}

const sleep = (ms: number): Promise<void> => new Promise(resolve => setTimeout(resolve, ms))

/**
 * A DevTools Protocol connection.
 *
 * Every request carries a timeout. Without one a command that never answers -
 * and there are several, `Runtime.evaluate` on a promise that never settles
 * being the one that bit - hangs the whole run with no output and no error.
 */
class Devtools {
  private nextId = 0
  private closed = false
  private readonly pending = new Map<number, { resolve: (result: any) => void, reject: (error: Error) => void, timer: ReturnType<typeof setTimeout> }>()

  private constructor(private readonly socket: WebSocket) {}

  static async connect(url: string): Promise<Devtools> {
    const socket = new WebSocket(url)

    await new Promise<void>((resolve, reject) => {
      socket.onopen = () => resolve()
      socket.onerror = () => reject(new Error(`Could not open a DevTools connection at ${url}`))
    })

    const devtools = new Devtools(socket)

    // A closed socket has to be an error rather than silence. Every request
    // carries a timeout, so without this a browser that has gone away turns
    // into one slow timeout per command and a run that looks like it is still
    // working when it has not sent a byte in minutes.
    socket.onclose = () => {
      devtools.closed = true
      for (const [id, entry] of devtools.pending) {
        clearTimeout(entry.timer)
        devtools.pending.delete(id)
        entry.reject(new Error('The browser closed its DevTools connection'))
      }
    }

    socket.onmessage = (event) => {
      let message: { id?: number, result?: unknown }
      try {
        message = JSON.parse(String(event.data)) as { id?: number, result?: unknown }
      }
      catch {
        return
      }
      if (message.id == null)
        return

      const entry = devtools.pending.get(message.id)
      if (entry) {
        clearTimeout(entry.timer)
        devtools.pending.delete(message.id)
        entry.resolve(message.result ?? {})
      }
    }

    return devtools
  }

  get isClosed(): boolean {
    return this.closed
  }

  async send(method: string, params: Record<string, unknown> = {}, sessionId?: string, timeoutMs = 10000): Promise<any> {
    if (this.closed)
      throw new Error('The browser closed its DevTools connection')

    const id = ++this.nextId
    this.socket.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }))

    return await new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        reject(new Error(`DevTools command timed out: ${method}`))
      }, timeoutMs)

      this.pending.set(id, { resolve, reject, timer })
    })
  }

  close(): void {
    this.closed = true
    this.socket.close()
  }
}

/**
 * Sign in and keep the cookies.
 *
 * The form answers a browser with a 303 and a session cookie, so the request
 * asks for HTML and refuses to follow the redirect: the cookie is on the 303
 * itself.
 */
async function signIn(base: string, email: string, password: string): Promise<{ name: string, value: string }[]> {
  const response = await fetch(`${base}/api/auth/sign-in`, {
    method: 'POST',
    redirect: 'manual',
    headers: { 'Accept': 'text/html', 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ email, password }).toString(),
  })

  const cookies = response.headers.getSetCookie()
  if (cookies.length === 0)
    throw new Error(`${email} could not sign in at ${base}. Create the account first: buddy user:add ${email} --password '…' && buddy demo:account ${email}`)

  return cookies.map((cookie) => {
    const [pair] = cookie.split(';')
    const index = (pair ?? '').indexOf('=')
    return { name: (pair ?? '').slice(0, index), value: (pair ?? '').slice(index + 1) }
  }).filter(cookie => cookie.name.length > 0)
}

/** Wait up to six seconds for the document to finish; says whether it did. */
async function settled(devtools: Devtools, sessionId: string): Promise<boolean> {
  for (let attempt = 0; attempt < 24; attempt++) {
    const { result } = await devtools.send('Runtime.evaluate', {
      expression: 'document.readyState',
      returnByValue: true,
    }, sessionId, 5000)

    if (result?.value === 'complete')
      return true

    await sleep(250)
  }
  return false
}

/**
 * One page, in its own tab.
 *
 * A tab per shot rather than one tab walked through twenty navigations: a
 * long-lived headless target wedged partway through the set, and after that
 * every command on it timed out. A fresh target costs a few milliseconds and
 * bounds the damage to the frame that went wrong.
 */
/** Scroll the section starting with `anchor` up under the fixed header. True when it was found. */
function anchorScript(anchor: string): string {
  return `(() => {
    const want = ${JSON.stringify(anchor)}
    const text = element => element.textContent.replace(/\\s+/g, ' ').trim()
    const found = [...document.querySelectorAll('main h1, main h2, main h3, main figcaption')].find(element => text(element).startsWith(want))
    if (!found)
      return false
    const target = found.tagName === 'FIGCAPTION' ? (found.closest('figure') ?? found) : found
    const header = document.querySelector('body > header, header')
    const clearance = (header ? header.getBoundingClientRect().height : 0) + 32
    window.scrollTo({ top: Math.max(0, target.getBoundingClientRect().top + window.scrollY - clearance), behavior: 'instant' })
    return true
  })()`
}

async function photograph(devtools: Devtools, shot: Shot, context: { base: string, host: string, width: number, height: number, cookies: { name: string, value: string }[] }): Promise<string> {
  // A context of its own is a cookie jar of its own: a public page is
  // photographed as a visitor sees it, even after a signed-in shot.
  const { browserContextId } = await devtools.send('Target.createBrowserContext', {})
  if (!browserContextId)
    throw new Error('The browser would not open a private context')
  const { targetId } = await devtools.send('Target.createTarget', { url: 'about:blank', browserContextId })
  if (!targetId) {
    await devtools.send('Target.disposeBrowserContext', { browserContextId }, undefined, 5000).catch(() => {})
    throw new Error('The browser would not open a tab')
  }

  try {
    const { sessionId } = await devtools.send('Target.attachToTarget', { targetId, flatten: true })
    if (!sessionId)
      throw new Error('The browser would not attach to its own tab')

    await devtools.send('Page.enable', {}, sessionId)
    await devtools.send('Network.enable', {}, sessionId)

    for (const cookie of shot.auth ? context.cookies : [])
      await devtools.send('Network.setCookie', { name: cookie.name, value: cookie.value, domain: context.host, path: '/' }, sessionId)

    await devtools.send('Emulation.setDeviceMetricsOverride', {
      width: context.width,
      height: shot.height ?? context.height,
      deviceScaleFactor: 2,
      mobile: false,
    }, sessionId)

    await devtools.send('Page.navigate', { url: `${context.base}${shot.path}` }, sessionId)
    // A page still loading would be photographed half-drawn; no frame is better.
    if (!await settled(devtools, sessionId)) {
      log.warn(`${shot.path} did not finish loading within six seconds.`)
      return ''
    }

    if (shot.anchor) {
      const { result } = await devtools.send('Runtime.evaluate', { expression: anchorScript(shot.anchor), returnByValue: true }, sessionId, 5000)
      if (result?.value !== true) {
        log.warn(`${shot.path} has no heading or figure starting "${shot.anchor}" to frame.`)
        return ''
      }
    }

    // Fonts, images and the theme's first paint. Short, and the difference
    // between a finished page and one caught mid-swap.
    await sleep(600)

    const { data } = await devtools.send('Page.captureScreenshot', { format: 'webp', quality: 88 }, sessionId, 30000)
    return String(data ?? '')
  }
  finally {
    await devtools.send('Target.closeTarget', { targetId }, undefined, 5000).catch(() => {})
    await devtools.send('Target.disposeBrowserContext', { browserContextId }, undefined, 5000).catch(() => {})
  }
}

async function capture(options: Options): Promise<{ written: number, skipped: string[] }> {
  const base = String(options.base ?? 'http://localhost:3311').replace(/\/+$/, '')
  const out = String(options.out ?? 'docs/public/screenshots')
  const width = Number(options.width ?? 1280)
  const height = Number(options.height ?? 800)
  if (!Number.isInteger(width) || width < 320 || width > 4096 || !Number.isInteger(height) || height < 240 || height > 4096)
    throw new Error('--width and --height must be positive integers between 320x240 and 4096x4096')

  const binary = options.chrome ?? CHROME_CANDIDATES.find(candidate => existsSync(candidate))
  if (!binary)
    throw new Error(`No Chrome found. Pass --chrome <path>. Looked in: ${CHROME_CANDIDATES.join(', ')}`)

  const reachable = await fetch(base).then(response => response.ok).catch(() => false)
  if (!reachable)
    throw new Error(`Nothing is serving at ${base}. Start it first: buddy serve --port ${new URL(base).port || 80}`)

  const password = process.env.DOCS_SCREENSHOT_PASSWORD
  const cookies = password
    ? await signIn(base, String(options.email ?? 'demo@openfarm.ing'), String(password))
    : []

  if (cookies.length === 0)
    log.info('DOCS_SCREENSHOT_PASSWORD is not set, so the signed-in pages are skipped.')

  const reservation = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: () => new Response() })
  const port = reservation.port
  await reservation.stop(true)
  const profileDir = await mkdtemp(nodePath.join(tmpdir(), 'openfarming-screenshots-'))

  const chrome = Bun.spawn([
    binary,
    '--headless=new',
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${profileDir}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--hide-scrollbars',
    '--force-color-profile=srgb',
    'about:blank',
  ], { stdout: 'ignore', stderr: 'ignore', detached: process.platform !== 'win32' })

  const killChrome = (signal: 'SIGTERM' | 'SIGKILL' = 'SIGTERM') => {
    try {
      if (process.platform !== 'win32')
        process.kill(-chrome.pid, signal)
      else
        chrome.kill(signal)
    }
    catch {
      // Already gone, which is what was asked for.
    }
  }
  const onSignal = () => {
    killChrome()
  }
  process.once('SIGINT', onSignal)
  process.once('SIGTERM', onSignal)

  let devtools: Devtools | null = null
  try {
    let endpoint = ''
    for (let attempt = 0; attempt < 60 && !endpoint; attempt++) {
      endpoint = await fetch(`http://127.0.0.1:${port}/json/version`)
        .then(response => response.json() as Promise<{ webSocketDebuggerUrl?: string }>)
        .then(body => body.webSocketDebuggerUrl ?? '')
        .catch(() => '')

      if (!endpoint)
        await sleep(250)
    }

    if (!endpoint)
      throw new Error('Chrome started but never exposed a DevTools endpoint')

    devtools = await Devtools.connect(endpoint)
    const context = { base, host: new URL(base).hostname, width, height, cookies }

    await mkdir(out, { recursive: true })

    let written = 0
    const skipped: string[] = []
    for (const shot of SHOTS) {
      if (shot.auth && cookies.length === 0)
        continue

      const data = await photograph(devtools, shot, context)
      if (!data) {
        log.warn(`No frame came back for ${shot.name}; skipped.`)
        skipped.push(shot.name)
        continue
      }

      await writeFile(nodePath.join(out, `${shot.name}.webp`), Buffer.from(data, 'base64'))
      log.info(`${shot.name}.webp`)
      written++
    }

    return { written, skipped }
  }
  finally {
    process.off('SIGINT', onSignal)
    process.off('SIGTERM', onSignal)
    devtools?.close()
    killChrome()
    const force = setTimeout(() => {
      killChrome('SIGKILL')
    }, 4000)
    try {
      await chrome.exited
    }
    finally {
      clearTimeout(force)
      await rm(profileDir, { recursive: true, force: true }).catch(() => {})
    }
  }
}
