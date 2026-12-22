import type { AgentHandler } from '@stacksjs/desktop-build'
import { randomBytes } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path'
import process from 'node:process'

export interface OpenFarmDiscoverySpec {
  service: string
  defaultUrl: string
  defaultName: string
  urlKeys: string[]
  tokenKeys: string[]
  farmKeys?: string[]
}

export interface DiscoveredFarmProfile {
  id: string
  name: string
  url: string
  token: string
  farm?: string
  source: 'saved' | 'stacks' | 'env' | 'default'
  localPath?: string
  envFile?: string
  updatedAt: string
}

export interface DesktopSettingsState {
  /** Whether the person asked for the scan of their project folders, which reads tokens from `.env` files. */
  autoScan: boolean
  scanRoots: string[]
  refreshIntervalSec: number
}

export interface DiscoverySnapshot {
  profiles: DiscoveredFarmProfile[]
  activeProfileId: string
  scanRoots: string[]
  autoScan: boolean
  refreshIntervalSec: number
  stacksRegistryPath: string
  stacksRegistryExists: boolean
  scannedAt: string
}

interface SavedProfilesFile {
  activeId: string | null
  profiles: Array<{
    id: string
    name: string
    url: string
    token: string
    farm?: string
    localPath?: string
    updatedAt: string
  }>
}

const SKIP_DIRS = new Set([
  'node_modules',
  '.git',
  'storage',
  'dist',
  '.build',
  '.next',
  '.nuxt',
  '.output',
  'vendor',
  'Pods',
  'DerivedData',
  '.cache',
  'tmp',
  '.venv',
  'venv',
  'target',
  'build',
  'out',
])

const DEFAULT_SCAN_ROOT_SEGMENTS = [
  ['Code'],
  ['Code', 'Apps'],
  ['Projects'],
  ['Developer'],
  ['Sites'],
]

export function toTildePath(absPath: string): string {
  const home = homedir()
  if (absPath === home)
    return '~'
  if (absPath.startsWith(`${home}/`))
    return `~${absPath.slice(home.length)}`
  return absPath
}

export function expandTildePath(input: string): string {
  const trimmed = input.trim()
  if (!trimmed)
    return ''
  if (trimmed === '~')
    return homedir()
  if (trimmed.startsWith('~/'))
    return join(homedir(), trimmed.slice(2))
  return resolve(trimmed)
}

export function defaultScanRoots(): string[] {
  const home = homedir()
  const roots: string[] = []
  const seen = new Set<string>()
  for (const segs of DEFAULT_SCAN_ROOT_SEGMENTS) {
    const full = join(home, ...segs)
    if (!existsSync(full))
      continue
    try {
      const real = realpathSync(full)
      if (!statSync(real).isDirectory() || seen.has(real))
        continue
      seen.add(real)
      roots.push(toTildePath(full))
    }
    catch {
      // A folder that is gone or unreadable is simply not a place to search.
    }
  }
  if (roots.length === 0)
    roots.push('~/Code', '~/Code/Apps')
  return roots
}

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]', '::1'])
const MAX_ENV_FILE_BYTES = 64 * 1024
const ALLOWED_DESKTOP_ORIGINS = new Set([
  'craft://openfarm.ing',
  'craft://openfarming',
  'craft://localhost',
  'tauri://localhost',
  'app://openfarm.ing',
  'app://openfarming',
])

function isWithinDirectory(candidate: string, parent: string): boolean {
  const rel = relative(parent, candidate)
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))
}

/**
 * A second check behind the launcher's. `startDesktopAgent` answers only its
 * own window: every request needs the session cookie it made for this launch.
 */
function isAllowedLocalRequest(request: Request): boolean {
  const url = new URL(request.url)
  if (!LOOPBACK_HOSTS.has(url.hostname.toLowerCase()))
    return false

  const rawHostHeader = (request.headers.get('host') || '').trim()
  if (rawHostHeader) {
    try {
      const parsedHost = new URL(`http://${rawHostHeader}`).hostname.toLowerCase()
      if (!LOOPBACK_HOSTS.has(parsedHost))
        return false
    }
    catch {
      return false
    }
  }

  const fetchSite = (request.headers.get('sec-fetch-site') || '').trim().toLowerCase()
  if (fetchSite && fetchSite !== 'same-origin' && fetchSite !== 'none') {
    if (fetchSite === 'cross-site' || (request.method !== 'GET' && request.method !== 'HEAD'))
      return false
  }

  const origin = request.headers.get('origin')?.trim()
  if (origin) {
    if (origin === 'null')
      return false
    if (ALLOWED_DESKTOP_ORIGINS.has(origin.toLowerCase()))
      return true
    try {
      const parsed = new URL(origin)
      if (!LOOPBACK_HOSTS.has(parsed.hostname.toLowerCase()))
        return false
      if (parsed.origin !== url.origin)
        return false
      return true
    }
    catch {
      return false
    }
  }
  return true
}

export function normalizeHostUrl(raw: unknown, fallback: string): string {
  const value = String(raw ?? '').trim().replace(/\/+$/, '')
  if (!value)
    return fallback
  const withScheme = /^https?:\/\//i.test(value) ? value : `https://${value}`
  const parsed = new URL(withScheme)
  if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && LOOPBACK_HOSTS.has(parsed.hostname.toLowerCase())))
    throw new Error('Remote host URL must use https:// (http:// is allowed for localhost only).')
  if (parsed.username || parsed.password)
    throw new Error('URL cannot contain embedded credentials.')
  return parsed.origin
}

export function makeProfileId(service: string, url: string, farm?: string, name?: string): string {
  const host = url.replace(/^https?:\/\//i, '').replace(/[^\w.-]+/g, '-')
  const slug = (farm || name || 'default').toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-|-$/g, '') || 'default'
  return `${service}:${host}:${slug}`
}

function parseEnvContent(text: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line || line.startsWith('#'))
      continue
    const eq = line.indexOf('=')
    if (eq <= 0)
      continue
    const key = line.slice(0, eq).trim().replace(/^export\s+/, '')
    let val = line.slice(eq + 1).trim()
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith('\'') && val.endsWith('\'')))
      val = val.slice(1, -1)
    if (key)
      out[key] = val
  }
  return out
}

function firstValue(envMap: Record<string, string>, keys?: string[]): string {
  if (!keys)
    return ''
  for (const k of keys) {
    const val = (envMap[k] ?? '').trim()
    if (val)
      return val
  }
  return ''
}

function configDir(): string {
  const fromAgent = (process.env.STACKS_DESKTOP_DATA_DIR || '').trim()
  if (fromAgent)
    return fromAgent
  return join(homedir(), '.config', 'openfarming')
}

function profilesFile(): string {
  return join(configDir(), 'desktop-profiles.json')
}

function settingsFile(): string {
  return join(configDir(), 'desktop-settings.json')
}

function stacksRegistryPath(): string {
  return join(homedir(), '.config', 'stacks', 'hq-desktop.json')
}

function writePrivateJson(filePath: string, data: unknown): void {
  const dir = dirname(filePath)
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  try {
    chmodSync(dir, 0o700)
  }
  catch {
    // Some volumes have no permissions to set; the file is still written.
  }
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.${randomBytes(6).toString('hex')}.tmp`
  writeFileSync(tmpPath, `${JSON.stringify(data, null, 2)}\n`, { mode: 0o600 })
  try {
    chmodSync(tmpPath, 0o600)
  }
  catch {
    // As above: the volume may not support permissions.
  }
  renameSync(tmpPath, filePath)
}

/**
 * The scan is on only once somebody turned it on. Earlier versions stored
 * `autoScan: true` without asking, so the answer has a name of its own.
 */
type StoredSettings = Omit<DesktopSettingsState, 'autoScan'> & { scanOptIn: boolean }

function readSettings(): DesktopSettingsState {
  const fallback: DesktopSettingsState = {
    autoScan: false,
    scanRoots: defaultScanRoots(),
    refreshIntervalSec: 60,
  }
  try {
    const raw = JSON.parse(readFileSync(settingsFile(), 'utf8')) as Partial<StoredSettings>
    return {
      autoScan: raw.scanOptIn === true,
      scanRoots: Array.isArray(raw.scanRoots) && raw.scanRoots.length > 0 ? raw.scanRoots.map(String) : fallback.scanRoots,
      refreshIntervalSec: typeof raw.refreshIntervalSec === 'number' && raw.refreshIntervalSec >= 0 ? raw.refreshIntervalSec : 60,
    }
  }
  catch {
    return fallback
  }
}

function readSavedProfiles(): SavedProfilesFile {
  try {
    const raw = JSON.parse(readFileSync(profilesFile(), 'utf8')) as Partial<SavedProfilesFile>
    return {
      activeId: typeof raw.activeId === 'string' ? raw.activeId : null,
      profiles: Array.isArray(raw.profiles) ? raw.profiles : [],
    }
  }
  catch {
    return { activeId: null, profiles: [] }
  }
}

function scanEnvRoots(spec: OpenFarmDiscoverySpec, roots: string[]): DiscoveredFarmProfile[] {
  const found: DiscoveredFarmProfile[] = []
  const visited = new Set<string>()
  const maxDepth = 3
  const realHome = (() => {
    try { return realpathSync(homedir()) }
    catch { return resolve(homedir()) }
  })()

  const visit = (dir: string, depth: number, realRoot: string) => {
    if (depth > maxDepth || found.length >= 200)
      return
    let real = dir
    try {
      real = realpathSync(dir)
    }
    catch {
      return
    }
    if (!isWithinDirectory(real, realRoot) || !isWithinDirectory(real, realHome))
      return
    if (visited.has(real))
      return
    visited.add(real)

    // Load `.env` first so `.env.local` overrides it cleanly when deduping by profile ID.
    for (const envName of ['.env', '.env.local']) {
      const envPath = join(real, envName)
      if (!existsSync(envPath))
        continue
      try {
        const info = statSync(envPath)
        if (!info.isFile() || info.size > MAX_ENV_FILE_BYTES)
          continue
        const parsed = parseEnvContent(readFileSync(envPath, 'utf8'))
        const token = firstValue(parsed, spec.tokenKeys)
        const rawUrl = firstValue(parsed, spec.urlKeys)
        const farm = firstValue(parsed, spec.farmKeys)
        if (!token && !rawUrl)
          continue
        const url = normalizeHostUrl(rawUrl || spec.defaultUrl, spec.defaultUrl)
        const name = farm || basename(real) || spec.defaultName
        found.push({
          id: makeProfileId(spec.service, url, farm, name),
          name,
          url,
          token,
          ...(farm ? { farm } : {}),
          source: 'env',
          localPath: toTildePath(real),
          envFile: toTildePath(envPath),
          updatedAt: new Date().toISOString(),
        })
      }
      catch {
        // An unreadable .env file only means this project is not offered.
      }
    }

    if (depth >= maxDepth)
      return
    try {
      for (const entry of readdirSync(real, { withFileTypes: true })) {
        if (!entry.isDirectory() || entry.name.startsWith('.') || SKIP_DIRS.has(entry.name))
          continue
        visit(join(real, entry.name), depth + 1, realRoot)
      }
    }
    catch {
      // A folder that cannot be listed is skipped, the others are still searched.
    }
  }

  for (const root of roots) {
    const abs = expandTildePath(root)
    if (!abs || !existsSync(abs) || !isWithinDirectory(abs, resolve(homedir())))
      continue
    try {
      const realRoot = realpathSync(abs)
      if (isWithinDirectory(realRoot, realHome))
        visit(realRoot, 0, realRoot)
    }
    catch {
      // A root that cannot be resolved is skipped, the others are still searched.
    }
  }

  return found
}

function buildSnapshot(spec: OpenFarmDiscoverySpec): DiscoverySnapshot {
  const settings = readSettings()
  const saved = readSavedProfiles()
  const byId = new Map<string, DiscoveredFarmProfile>()

  // Always include the default Open Farming cloud workspace so first launch works out of the box.
  const defaultId = makeProfileId(spec.service, spec.defaultUrl, 'default', 'default')
  byId.set(defaultId, {
    id: defaultId,
    name: spec.defaultName,
    url: spec.defaultUrl,
    token: '',
    farm: 'openfarm.ing',
    source: 'default',
    updatedAt: new Date().toISOString(),
  })

  if (settings.autoScan) {
    for (const envProfile of scanEnvRoots(spec, settings.scanRoots))
      byId.set(envProfile.id, envProfile)
  }

  for (const savedItem of saved.profiles) {
    byId.set(savedItem.id, {
      ...savedItem,
      source: 'saved',
    })
  }

  const profiles = [...byId.values()]
  const activeProfileId = saved.activeId && byId.has(saved.activeId)
    ? saved.activeId
    : (profiles.find(p => p.source === 'saved')?.id || profiles.find(p => p.source === 'env')?.id || defaultId)

  const regPath = stacksRegistryPath()
  return {
    profiles,
    activeProfileId,
    scanRoots: settings.scanRoots,
    autoScan: settings.autoScan,
    refreshIntervalSec: settings.refreshIntervalSec,
    stacksRegistryPath: toTildePath(regPath),
    stacksRegistryExists: existsSync(regPath),
    scannedAt: new Date().toISOString(),
  }
}

export function createNativeDesktopAgentHandler(spec: OpenFarmDiscoverySpec): AgentHandler {
  let cached: DiscoverySnapshot | null = null
  let writeQueue: Promise<unknown> = Promise.resolve()
  const withWriteMutex = <T>(fn: () => T | Promise<T>): Promise<T> => {
    const next = writeQueue.then(fn, fn)
    writeQueue = next.catch(() => {})
    return next
  }
  const current = (force = false): DiscoverySnapshot => {
    if (!cached || force)
      cached = buildSnapshot(spec)
    return cached
  }

  return async (request: Request): Promise<Response> => {
    if (!isAllowedLocalRequest(request))
      return Response.json({ ok: false, message: 'Forbidden local desktop origin.' }, { status: 403 })

    const url = new URL(request.url)
    const pathname = url.pathname

    if (pathname === '/__desktop/health')
      return Response.json({ ok: true, service: spec.service })

    if (pathname === '/__desktop/local-projects' && request.method === 'GET')
      return Response.json(current(false))

    if (pathname === '/__desktop/local-projects/rescan' && request.method === 'POST')
      return Response.json(current(true))

    if (pathname === '/__desktop/local-projects/select' && request.method === 'POST') {
      const body = await request.json().catch(() => ({})) as { id?: string }
      return await withWriteMutex(() => {
        const saved = readSavedProfiles()
        saved.activeId = String(body.id ?? '').trim() || null
        writePrivateJson(profilesFile(), saved)
        return Response.json({ ok: true, snapshot: current(true) })
      })
    }

    if (pathname === '/__desktop/local-projects/save' && request.method === 'POST') {
      const body = await request.json().catch(() => ({})) as {
        url?: string
        farm?: string
        name?: string
        localPath?: string
      }
      let host: string
      try {
        host = normalizeHostUrl(body.url || spec.defaultUrl, spec.defaultUrl)
      }
      catch (err) {
        return Response.json({ ok: false, message: err instanceof Error ? err.message : 'Invalid URL.' }, { status: 400 })
      }
      const farm = String(body.farm ?? '').trim()
      const name = String(body.name ?? '').trim() || farm || host.replace(/^https?:\/\//, '')
      const id = makeProfileId(spec.service, host, farm, name)
      return await withWriteMutex(() => {
        const saved = readSavedProfiles()
        const next = {
          id,
          name,
          url: host,
          // The app keeps the token in the keychain; this file holds none.
          token: '',
          ...(farm ? { farm } : {}),
          ...(body.localPath ? { localPath: String(body.localPath).trim() } : {}),
          updatedAt: new Date().toISOString(),
        }
        saved.profiles = [...saved.profiles.filter(p => p.id !== id), next]
        saved.activeId = id
        writePrivateJson(profilesFile(), saved)
        return Response.json({ ok: true, profile: next, snapshot: current(true) })
      })
    }

    if (pathname === '/__desktop/local-projects/forget-tokens' && request.method === 'POST') {
      return await withWriteMutex(() => {
        const saved = readSavedProfiles()
        saved.profiles = saved.profiles.map(p => ({ ...p, token: '' }))
        writePrivateJson(profilesFile(), saved)
        return Response.json({ ok: true, snapshot: current(true) })
      })
    }

    if (pathname === '/__desktop/local-projects' && request.method === 'DELETE') {
      const id = url.searchParams.get('id') || ''
      return await withWriteMutex(() => {
        const saved = readSavedProfiles()
        saved.profiles = saved.profiles.filter(p => p.id !== id)
        if (saved.activeId === id)
          saved.activeId = null
        writePrivateJson(profilesFile(), saved)
        return Response.json({ ok: true, snapshot: current(true) })
      })
    }

    if (pathname === '/__desktop/settings' && request.method === 'POST') {
      const body = await request.json().catch(() => ({})) as {
        autoScan?: boolean
        scanRoots?: string[]
        refreshIntervalSec?: number
        resetRoots?: boolean
      }
      if (Array.isArray(body.scanRoots)) {
        const home = resolve(homedir())
        const outsideHome = body.scanRoots.some((r) => {
          const abs = expandTildePath(String(r))
          return abs.length > 0 && !isWithinDirectory(abs, home)
        })
        if (outsideHome)
          return Response.json({ ok: false, message: 'Scan roots must stay within the user home directory.' }, { status: 400 })
      }
      return await withWriteMutex(() => {
        const prev = readSettings()
        const next: StoredSettings = {
          scanOptIn: typeof body.autoScan === 'boolean' ? body.autoScan : prev.autoScan,
          scanRoots: body.resetRoots
            ? defaultScanRoots()
            : (Array.isArray(body.scanRoots) && body.scanRoots.length > 0 ? body.scanRoots.map(String) : prev.scanRoots),
          refreshIntervalSec: typeof body.refreshIntervalSec === 'number' && body.refreshIntervalSec >= 0
            ? body.refreshIntervalSec
            : prev.refreshIntervalSec,
        }
        writePrivateJson(settingsFile(), next)
        return Response.json({ ok: true, snapshot: current(true) })
      })
    }

    return Response.json({ ok: false, message: 'Not found' }, { status: 404 })
  }
}
