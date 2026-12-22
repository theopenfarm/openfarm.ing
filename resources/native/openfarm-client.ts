import type { LocalDiscoverySnapshot } from './desktop-sync'
import {
  deleteLocalProject,
  fetchLocalDiscoverySnapshot,
  forgetLocalProjectTokens,
  notifyOtherWindows,
  openNativeSettingsWindow,
  postSaveLocalProject,
  postSelectLocalProject,
  readCraftStorage,
  saveDesktopDiscoverySettings,
  writeCraftStorage,
} from './desktop-sync'

export const DEFAULT_OPENFARM_URL = 'https://openfarm.ing'
const STORE_KEY = 'openfarm.native.profiles.v1'
const TOKEN_KEY_PREFIX = 'openfarm.native.token.v1.'

export interface FarmProfile {
  id: string
  name: string
  url: string
  token: string
  farm?: string
  farmId?: number
  source?: 'saved' | 'stacks' | 'env' | 'default'
  localPath?: string
  updatedAt?: string
}

function farmQuerySuffix(profile: FarmProfile): string {
  const id = Number(profile.farmId)
  return Number.isSafeInteger(id) && id > 0 ? `?farm_id=${id}` : ''
}

function farmQueryAppend(profile: FarmProfile): string {
  const id = Number(profile.farmId)
  return Number.isSafeInteger(id) && id > 0 ? `&farm_id=${id}` : ''
}

function profileFarmBody(profile: FarmProfile): { farm_id?: number } {
  const id = Number(profile.farmId)
  return Number.isSafeInteger(id) && id > 0 ? { farm_id: id } : {}
}

function loneWorkerStorageKey(profile: FarmProfile): string {
  const farmPart = Number.isSafeInteger(Number(profile.farmId)) && Number(profile.farmId) > 0
    ? String(profile.farmId)
    : (profile.farm || 'default')
  return `openfarm.lone_worker.${profile.id}.${farmPart}`
}

export function loadLoneWorkerSessionId(profile: FarmProfile): string {
  try {
    return String(readCraftStorage(loneWorkerStorageKey(profile)) || '')
  }
  catch {
    return ''
  }
}

export function saveLoneWorkerSessionId(profile: FarmProfile, sessionId: string): void {
  try {
    writeCraftStorage(loneWorkerStorageKey(profile), sessionId)
  }
  catch {}
}

export interface FarmProfileStore {
  activeId: string
  profiles: FarmProfile[]
}

export interface FarmInfo {
  id: number
  name: string
  region: string
  hectares: number
  segment: string
}

export interface FarmField {
  id: number
  name: string
  crop: string
  hectares: number
  status: string
  lastFlown: string
  detections: number
  treatedHectares: number
}

export interface FarmFlight {
  id: number
  field: string
  purpose: string
  status: string
  flownOn: string
  hectares: number
  detections: number
}

export interface FarmDetection {
  id: number
  kind: string
  label: string
  severity: string
  status: string
  field: string
  foundOn: string
  /** The model was unsure of this one and nobody has confirmed it yet. */
  needsReview?: boolean
  /** `[longitude, latitude]`, or null when the finding has no position. */
  coordinates?: [number, number] | null
  confidence?: number
  hectares?: number
}

export interface ManagedCapability {
  slug: string
  name: string
  category: string
  tagline: string
  status: 'active' | 'paused' | 'requested' | 'off'
  cadenceDays: number
  fieldNames: string[]
  lastFlown: string
  flights: number
}

export interface CapabilityGroup {
  key: string
  capabilities: ManagedCapability[]
}

export interface HerdingMoveItem {
  id: number
  herdName: string
  fromField: string
  toField: string
  status: string
  scheduledFor?: string
  completedAt?: string
  welfareScore?: number
  notes?: string
}

export interface FarmDashboardData {
  authenticated: boolean
  mode: 'live' | 'demo'
  fetchedAt: string
  user: { id: number, name: string, email: string } | null
  farm: FarmInfo | null
  farms: FarmInfo[]
  totals: {
    fields: number
    hectares: number
    detections: number
    treatedHectares: number
  }
  fields: FarmField[]
  flights: FarmFlight[]
  detections: FarmDetection[]
  capabilities: CapabilityGroup[]
  herdingMoves: HerdingMoveItem[]
}

export type DetectionSortMode = 'recent' | 'severity' | 'field'

function defaultProfile(): FarmProfile {
  return {
    id: 'openfarming:openfarm.ing:default',
    name: 'Open Farming',
    url: DEFAULT_OPENFARM_URL,
    token: '',
    farm: 'openfarm.ing',
    source: 'default',
  }
}

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]', '::1'])

export function normalizeFarmUrl(raw: string): string {
  const trimmed = String(raw || '').trim().replace(/\/+$/, '')
  if (!trimmed)
    return DEFAULT_OPENFARM_URL
  const candidate = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`
  try {
    const parsed = new URL(candidate)
    if (parsed.protocol === 'https:' && !parsed.username && !parsed.password)
      return parsed.origin
    if (parsed.protocol === 'http:' && LOOPBACK_HOSTS.has(parsed.hostname.toLowerCase()) && !parsed.username && !parsed.password)
      return parsed.origin
  }
  catch {}
  return DEFAULT_OPENFARM_URL
}

interface SecureStorage {
  getSync: (key: string) => string | null
  set: (key: string, value: string) => Promise<unknown>
  remove: (key: string) => Promise<unknown>
}

/** The platform's keychain, where this app runs in a host that has one. */
function secureStorage(): SecureStorage | null {
  const store = (globalThis as Record<string, any>).craft?.secureStorage
  return typeof store?.getSync === 'function' && typeof store?.set === 'function' && typeof store?.remove === 'function' ? store : null
}

function secureToken(id: string): string {
  try {
    return String(secureStorage()?.getSync(`${TOKEN_KEY_PREFIX}${id}`) ?? '')
  }
  catch {
    return ''
  }
}

/** Put a profile's token in the keychain (an empty one clears it). True only once it reads back. */
async function writeSecureToken(id: string, token: string): Promise<boolean> {
  const store = secureStorage()
  if (!store)
    return false
  try {
    const key = `${TOKEN_KEY_PREFIX}${id}`
    await (token ? store.set(key, token) : store.remove(key))
  }
  catch {}
  return secureToken(id) === token
}

/** Tokens on their way to the keychain. They are used from here and never written in plain text. */
const tokensInTransit = new Map<string, string>()
const migrationsTried = new Set<string>()

/** Move tokens an earlier version left in plain storage to the keychain, once per run. */
function migrateStoredTokens(profiles: FarmProfile[]): void {
  if (!secureStorage())
    return
  for (const { id, token } of profiles) {
    const attempt = `${id} ${token}`
    if (!token || migrationsTried.has(attempt))
      continue
    migrationsTried.add(attempt)
    // saveStore leaves out a token the keychain holds, and keeps one it does not.
    void writeSecureToken(id, token).then(moved => moved && saveStore(loadProfiles()))
  }
}

export function loadProfiles(): FarmProfileStore {
  const raw = readCraftStorage(STORE_KEY)
  if (raw) {
    try {
      const parsed = JSON.parse(raw) as Partial<FarmProfileStore>
      const stored = Array.isArray(parsed.profiles) && parsed.profiles.length > 0
        ? parsed.profiles
        : [defaultProfile()]
      migrateStoredTokens(stored)
      const list = stored.map(p => ({ ...p, token: tokensInTransit.get(p.id) ?? (p.token || secureToken(p.id)) }))
      const activeId = typeof parsed.activeId === 'string' && list.some(p => p.id === parsed.activeId)
        ? parsed.activeId
        : list[0]!.id
      return { activeId, profiles: list }
    }
    catch {}
  }
  const fallback = defaultProfile()
  return { activeId: fallback.id, profiles: [fallback] }
}

function saveStore(store: FarmProfileStore): void {
  const profiles = store.profiles.map(p => tokensInTransit.has(p.id) || (p.token && secureToken(p.id) === p.token) ? { ...p, token: '' } : p)
  writeCraftStorage(STORE_KEY, JSON.stringify({ ...store, profiles }))
}

/** Keep a new token in the keychain, or in plain storage when the keychain cannot take it. */
async function keepToken(id: string, token: string): Promise<void> {
  const secured = await writeSecureToken(id, token)
  if (tokensInTransit.get(id) !== token)
    return
  tokensInTransit.delete(id)
  if (secured)
    return
  const store = loadProfiles()
  store.profiles = store.profiles.map(p => p.id === id ? { ...p, token } : p)
  saveStore(store)
}

export function activeProfile(): FarmProfile {
  const store = loadProfiles()
  return store.profiles.find(p => p.id === store.activeId) ?? store.profiles[0] ?? defaultProfile()
}

export function selectProfile(id: string): FarmProfile | null {
  const store = loadProfiles()
  const match = store.profiles.find(p => p.id === id)
  if (!match)
    return null
  store.activeId = match.id
  saveStore(store)
  void postSelectLocalProject(match.id)
  notifyOtherWindows({ type: 'of:sync', reason: 'select' })
  return match
}

export function saveFarmProfile(input: {
  url: string
  token: string
  farm?: string
  name?: string
}): FarmProfile {
  const store = loadProfiles()
  const url = normalizeFarmUrl(input.url)
  const host = url.replace(/^https?:\/\//i, '').replace(/[^\w.-]+/g, '-')
  const farm = (input.farm || '').trim()
  const name = (input.name || '').trim() || farm || host
  const slug = (farm || name || 'default').toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-|-$/g, '') || 'default'
  const id = `openfarming:${host}:${slug}`
  const profile: FarmProfile = {
    id,
    name,
    url,
    token: input.token.trim(),
    ...(farm ? { farm } : {}),
    source: 'saved',
    updatedAt: new Date().toISOString(),
  }
  store.profiles = [...store.profiles.filter(p => p.id !== id), profile]
  store.activeId = id
  if (secureStorage())
    tokensInTransit.set(id, profile.token)
  saveStore(store)
  void postSaveLocalProject({ url, farm, name })
  // The other windows read the token from storage, so tell them once it is there.
  void (secureStorage() ? keepToken(id, profile.token) : Promise.resolve())
    .then(() => notifyOtherWindows({ type: 'of:sync', reason: 'save' }))
  return profile
}

/**
 * Forget a holding on this device and end its session on the server. The
 * holding is gone from this device when this returns; the message it resolves
 * to says what the server confirmed.
 */
export async function removeProfile(id: string): Promise<string> {
  const store = loadProfiles()
  const removed = store.profiles.find(p => p.id === id)
  store.profiles = store.profiles.filter(p => p.id !== id)
  if (store.profiles.length === 0)
    store.profiles = [defaultProfile()]
  if (!store.profiles.some(p => p.id === store.activeId))
    store.activeId = store.profiles[0]!.id
  tokensInTransit.delete(id)
  saveStore(store)
  const cleared = secureStorage() ? writeSecureToken(id, '') : Promise.resolve(true)
  void deleteLocalProject(id)
  notifyOtherWindows({ type: 'of:sync', reason: 'remove' })
  if (!removed)
    return 'This holding was already removed.'

  const notes = ['Signed out and removed from this device.']
  if (!await cleared)
    notes.push('Its token could not be deleted from the keychain.')
  if (removed.token) {
    // A queued abort needs this sign-in, so send it before ending the session.
    const { remaining } = await flushOfflineMutations(removed)
    if (remaining > 0)
      notes.push(`${remaining === 1 ? 'One queued action' : `${remaining} queued actions`} never reached the server and will be sent only if you sign in to this holding again. If a herding flight should stop, stop it with the controller or the emergency stop.`)
    if (removed.token.startsWith('of_live_'))
      notes.push('The API key itself still works. Revoke it in the web console if nothing else uses it.')
    else if (!await revokeSession(removed))
      notes.push('The server did not confirm that the session ended. Sign out your other sessions in the web console.')
  }
  return notes.join(' ')
}

async function revokeSession(profile: FarmProfile): Promise<boolean> {
  const res = await fetchWithTimeout(`${normalizeFarmUrl(profile.url)}/api/auth/sign-out`, {
    method: 'POST',
    headers: authHeaders(profile),
  }).catch(() => null)
  return res?.ok === true
}

export async function syncLocalFarmProjects(forceRescan = false): Promise<{ store: FarmProfileStore, snapshot: LocalDiscoverySnapshot }> {
  const snapshot = await fetchLocalDiscoverySnapshot(forceRescan)
  const store = loadProfiles()
  if (snapshot.agentAvailable && snapshot.profiles.length > 0) {
    const byId = new Map<string, FarmProfile>()
    for (const p of snapshot.profiles) {
      byId.set(p.id, {
        id: p.id,
        name: p.name,
        url: p.url,
        token: p.token || '',
        farm: p.farm,
        source: p.source,
        localPath: p.localPath,
        updatedAt: p.updatedAt,
      })
    }
    for (const local of store.profiles) {
      if (local.source === 'saved' || local.token)
        byId.set(local.id, local)
    }
    const prevActive = store.profiles.find(p => p.id === store.activeId)
    store.profiles = [...byId.values()]
    if (
      !store.profiles.some(p => p.id === store.activeId)
      || (prevActive?.source === 'default' && snapshot.activeProfileId && byId.has(snapshot.activeProfileId))
    )
      store.activeId = snapshot.activeProfileId || store.profiles[0]!.id
    saveStore(store)
    // Earlier versions also left saved tokens in the desktop agent's own file.
    // Clear them there once this store has them.
    const agentTokens = snapshot.profiles.filter(p => p.source === 'saved' && p.token)
    if (agentTokens.length > 0) {
      const kept = loadProfiles().profiles
      if (agentTokens.every(p => kept.find(k => k.id === p.id)?.token))
        void forgetLocalProjectTokens()
    }
  }
  return { store, snapshot }
}

export async function updateDiscoverySettings(input: {
  autoScan?: boolean
  scanRoots?: string[]
  refreshIntervalSec?: number
  resetRoots?: boolean
}): Promise<{ store: FarmProfileStore, snapshot: LocalDiscoverySnapshot }> {
  const snapshot = await saveDesktopDiscoverySettings(input)
  const store = loadProfiles()
  return { store, snapshot }
}

function authHeaders(profile: FarmProfile): Record<string, string> {
  const headers: Record<string, string> = { Accept: 'application/json' }
  if (profile.token)
    headers.Authorization = `Bearer ${profile.token}`
  return headers
}

function formatClock(iso?: string): string {
  const date = iso ? new Date(iso) : new Date()
  if (Number.isNaN(date.getTime()))
    return ''
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
}

export class HttpRejectionError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.name = 'HttpRejectionError'
    this.status = status
  }
}

export function normalizeHerdingMove(raw: Record<string, any>): HerdingMoveItem {
  const id = Number(raw.id ?? 0)
  return {
    id,
    herdName: String(raw.herdName ?? raw.herd ?? `Move #${id}`),
    fromField: String(raw.fromField ?? raw.from ?? 'Origin'),
    toField: String(raw.toField ?? raw.to ?? 'Destination'),
    status: String(raw.status ?? 'planned'),
    scheduledFor: typeof (raw.scheduledFor ?? raw.plannedAt ?? raw.authorisedAt) === 'string'
      ? String(raw.scheduledFor ?? raw.plannedAt ?? raw.authorisedAt)
      : undefined,
    completedAt: typeof raw.completedAt === 'string' ? raw.completedAt : undefined,
    welfareScore: typeof (raw.welfareScore ?? raw.stockmanshipScore) === 'number'
      ? Number(raw.welfareScore ?? raw.stockmanshipScore)
      : undefined,
    notes: typeof (raw.notes ?? raw.summary) === 'string'
      ? String(raw.notes ?? raw.summary)
      : undefined,
  }
}

export async function fetchFarmDashboard(profile: FarmProfile, signal?: AbortSignal): Promise<FarmDashboardData> {
  const baseUrl = normalizeFarmUrl(profile.url)
  const headers = authHeaders(profile)
  const qs = farmQuerySuffix(profile)

  const nativeRes = await fetchWithTimeout(`${baseUrl}/api/native/dashboard${qs}`, { headers, signal }).catch(() => null)
  if (nativeRes && nativeRes.ok) {
    const data = await nativeRes.json() as Partial<FarmDashboardData>
    return {
      authenticated: Boolean(data.authenticated),
      mode: data.mode === 'live' ? 'live' : 'demo',
      fetchedAt: formatClock(data.fetchedAt),
      user: data.user ?? null,
      farm: data.farm ?? null,
      farms: Array.isArray(data.farms) ? data.farms : [],
      totals: data.totals ?? { fields: 0, hectares: 0, detections: 0, treatedHectares: 0 },
      fields: Array.isArray(data.fields) ? data.fields : [],
      flights: Array.isArray(data.flights) ? data.flights : [],
      detections: Array.isArray(data.detections) ? data.detections : [],
      capabilities: Array.isArray(data.capabilities) ? data.capabilities : [],
      herdingMoves: Array.isArray(data.herdingMoves) ? data.herdingMoves.map(m => normalizeHerdingMove(m as unknown as Record<string, any>)) : [],
    }
  }
  if (profile.token) {
    if (!nativeRes)
      throw new Error(`Unable to reach ${baseUrl}. Live holding telemetry was not replaced with demo data.`)
    if (nativeRes.status === 401 || nativeRes.status === 403)
      throw new Error(`Authentication failed (HTTP ${nativeRes.status}). Sign in again or rotate your token in Settings.`)
    if (nativeRes.status === 429)
      throw new Error('Rate limited by holding server (HTTP 429). Retry shortly; live data was not replaced with demo data.')
    throw new Error(`Holding server unavailable (HTTP ${nativeRes.status}). Retry shortly; live data was not replaced with demo data.`)
  }

  // Graceful fallback to public endpoints (/api/field-report + /api/features)
  const [reportRes, featuresRes] = await Promise.all([
    fetchWithTimeout(`${baseUrl}/api/field-report`, { headers, signal }).catch(() => null),
    fetchWithTimeout(`${baseUrl}/api/features`, { headers, signal }).catch(() => null),
  ])

  const reportPayload = reportRes && reportRes.ok ? await reportRes.json().catch(() => null) as any : null
  const featuresPayload = featuresRes && featuresRes.ok ? await featuresRes.json().catch(() => null) as any : null
  const report = reportPayload?.data ?? null
  const featureList: any[] = Array.isArray(featuresPayload?.data) ? featuresPayload.data : []

  if (!report && featureList.length === 0)
    throw new Error(`Unable to reach ${baseUrl}. Check your network connection or host URL.`)

  const fieldName = typeof report?.field === 'string' ? report.field : String(report?.field?.name ?? 'North Parcel')
  const cropName = typeof report?.crop === 'string' ? report.crop : String(report?.field?.crop ?? 'Winter Wheat')
  const hectares = Number(report?.hectares ?? report?.field?.hectares ?? 42)
  const flownAt = String(report?.flownAt ?? report?.mission?.flownAt ?? '')
  const treatedHectares = Number(report?.treatedHectares ?? report?.treatment?.treatedHectares ?? 0)
  const farmName = typeof report?.farm === 'string' ? report.farm : String(report?.farm?.name ?? 'Open Farming')
  const farmRegion = typeof report?.region === 'string' ? report.region : String(report?.farm?.region ?? '')

  const fields: FarmField[] = report
    ? [{
        id: 1,
        name: fieldName,
        crop: cropName,
        hectares,
        status: 'active',
        lastFlown: flownAt,
        detections: Array.isArray(report.detections) ? report.detections.length : 0,
        treatedHectares,
      }]
    : []

  const flights: FarmFlight[] = report
    ? [{
        id: 1,
        field: fieldName,
        purpose: String(report.mission?.purpose ?? 'targeted-weed-control'),
        status: String(report.mission?.status ?? 'complete'),
        flownOn: flownAt,
        hectares: Number(report.mission?.hectaresCovered ?? hectares),
        detections: Array.isArray(report.detections) ? report.detections.length : 0,
      }]
    : []

  const detections: FarmDetection[] = Array.isArray(report?.detections)
    ? report.detections.map((item: any, idx: number) => ({
        id: idx + 1,
        kind: String(item.kind ?? 'weed'),
        label: String(item.label ?? 'Detection'),
        severity: String(item.severity ?? 'medium'),
        status: 'open',
        field: fieldName,
        foundOn: flownAt,
        confidence: Number(item.confidence ?? 0.92),
        hectares: Number(item.hectares ?? ((item.area_m2 ?? 0) / 10_000)),
      }))
    : []

  const capabilities: CapabilityGroup[] = ['detect', 'act', 'operate'].map(key => ({
    key,
    capabilities: featureList
      .filter(f => String(f.category ?? '') === key)
      .map((f, idx) => ({
        slug: String(f.slug ?? ''),
        name: String(f.name ?? ''),
        category: key,
        tagline: String(f.tagline ?? ''),
        status: idx < 2 ? 'active' as const : 'off' as const,
        cadenceDays: 14,
        fieldNames: [],
        lastFlown: idx < 2 ? flownAt : '',
        flights: idx < 2 ? 1 : 0,
      })),
  })).filter(g => g.capabilities.length > 0)

  return {
    authenticated: false,
    mode: 'demo',
    fetchedAt: formatClock(),
    user: null,
    farm: report
      ? {
          id: 0,
          name: `${farmName} (Sample)`,
          region: farmRegion,
          hectares,
          segment: 'arable',
        }
      : {
          id: 0,
          name: 'Open Farming',
          region: 'openfarm.ing',
          hectares: 0,
          segment: 'arable',
        },
    farms: [],
    totals: {
      fields: fields.length,
      hectares: fields.reduce((sum, f) => sum + f.hectares, 0),
      detections: detections.length,
      treatedHectares: fields.reduce((sum, f) => sum + f.treatedHectares, 0),
    },
    fields,
    flights,
    detections,
    capabilities,
    herdingMoves: [],
  }
}

const NATIVE_FETCH_TIMEOUT_MS = 15_000

async function fetchWithTimeout(
  url: string,
  init: RequestInit = {},
  timeoutMs = NATIVE_FETCH_TIMEOUT_MS,
): Promise<Response> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  const external = init.signal
  const onExternalAbort = () => controller.abort()
  if (external) {
    if (external.aborted)
      controller.abort()
    else
      external.addEventListener('abort', onExternalAbort, { once: true })
  }
  try {
    return await fetch(url, { ...init, signal: controller.signal })
  }
  finally {
    clearTimeout(timer)
    if (external)
      external.removeEventListener('abort', onExternalAbort)
  }
}

export async function signInToOpenFarming(
  hostUrl: string,
  email: string,
  password: string,
  displayName?: string,
): Promise<{ profile: FarmProfile, message: string }> {
  const baseUrl = normalizeFarmUrl(hostUrl)
  const res = await fetchWithTimeout(`${baseUrl}/api/auth/sign-in`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
    body: JSON.stringify({ email: email.trim().toLowerCase(), password }),
  })
  const body = await res.json().catch(() => ({})) as { success?: boolean, token?: string, message?: string, requires_two_factor?: boolean }
  if (body.requires_two_factor)
    throw new Error('This account requires 2FA. Paste an API token in Manual Connection or sign in on the web.')
  if (!res.ok || !body.token)
    throw new Error(body.message || 'Sign-in failed. Verify your email, password, and host URL.')

  const profile = saveFarmProfile({
    url: baseUrl,
    token: body.token,
    farm: email.trim().toLowerCase(),
    name: displayName?.trim() || email.split('@')[0] || 'My Farm',
  })
  return { profile, message: `Signed in to ${profile.name}.` }
}

export async function testFarmConnection(profile: FarmProfile): Promise<{
  ok: boolean
  latencyMs: number
  mode?: string
  detectionCount?: number
  error?: string
}> {
  const started = Date.now()
  try {
    const data = await fetchFarmDashboard(profile)
    return {
      ok: true,
      latencyMs: Date.now() - started,
      mode: data.mode,
      detectionCount: data.detections.length,
    }
  }
  catch (err) {
    return {
      ok: false,
      latencyMs: Date.now() - started,
      error: err instanceof Error ? err.message : 'Connection failed',
    }
  }
}

export async function updateDetectionStatus(
  profile: FarmProfile,
  detectionId: number,
  intent: 'treated' | 'dismiss' | 'reopen',
): Promise<{ ok: boolean, status: string }> {
  const baseUrl = normalizeFarmUrl(profile.url)
  const res = await fetchWithTimeout(`${baseUrl}/api/native/detections/${encodeURIComponent(String(detectionId))}`, {
    method: 'POST',
    headers: { ...authHeaders(profile), 'Content-Type': 'application/json' },
    body: JSON.stringify({ intent }),
  })
  const body = await res.json().catch(() => ({})) as { ok?: boolean, status?: string, message?: string }
  if (!res.ok || !body.ok)
    throw new HttpRejectionError(res.status, body.message || 'Could not update the detection.')
  return { ok: true, status: body.status || intent }
}

export async function scheduleFarmFlight(
  profile: FarmProfile,
  fieldId: number,
  purpose: string,
): Promise<{ ok: boolean, status: string }> {
  const baseUrl = normalizeFarmUrl(profile.url)
  const res = await fetchWithTimeout(`${baseUrl}/api/native/flights`, {
    method: 'POST',
    headers: { ...authHeaders(profile), 'Content-Type': 'application/json' },
    body: JSON.stringify({ field_id: fieldId, purpose }),
  })
  const body = await res.json().catch(() => ({})) as { ok?: boolean, status?: string, message?: string }
  if (!res.ok || !body.ok)
    throw new HttpRejectionError(res.status, body.message || 'Could not schedule the flight.')
  return { ok: true, status: body.status || 'scheduled' }
}

export async function cancelFarmFlight(
  profile: FarmProfile,
  flightId: number,
): Promise<{ ok: boolean }> {
  const baseUrl = normalizeFarmUrl(profile.url)
  const res = await fetchWithTimeout(`${baseUrl}/api/native/flights/${encodeURIComponent(String(flightId))}/cancel`, {
    method: 'POST',
    headers: { ...authHeaders(profile), 'Content-Type': 'application/json' },
  })
  const body = await res.json().catch(() => ({})) as { ok?: boolean, message?: string }
  if (!res.ok || !body.ok)
    throw new HttpRejectionError(res.status, body.message || 'Could not cancel the flight.')
  return { ok: true }
}

export async function updateFarmCapability(
  profile: FarmProfile,
  slug: string,
  intent: 'enable' | 'pause' | 'disable',
  cadenceDays = 14,
): Promise<{ ok: boolean, status: string }> {
  const baseUrl = normalizeFarmUrl(profile.url)
  const res = await fetchWithTimeout(`${baseUrl}/api/native/capabilities`, {
    method: 'POST',
    headers: { ...authHeaders(profile), 'Content-Type': 'application/json' },
    body: JSON.stringify({ slug, intent, cadence_days: cadenceDays, ...profileFarmBody(profile) }),
  })
  const body = await res.json().catch(() => ({})) as { ok?: boolean, status?: string, message?: string }
  if (!res.ok || !body.ok)
    throw new Error(body.message || 'Sign in to your holding to update capabilities.')
  return { ok: true, status: body.status || intent }
}

export interface HerdingCompleteTelemetry {
  head_after: number
  drive_minutes: number
  head_stragglers?: number
  peak_mob_speed_ms?: number
  closest_approach_m?: number
  peak_altitude_m?: number
  peak_distress?: number
  peak_received_spl_db?: number
  ease_offs?: number
  speaker_cues?: number
  observed_flight_zone_m?: number
  battery_end_pct?: number
  relief_swaps?: number
  summary?: string
}

export async function runHerdingAction(
  profile: FarmProfile,
  moveId: number,
  action: 'authorise' | 'start' | 'complete' | 'abort',
  telemetry?: HerdingCompleteTelemetry,
): Promise<{ ok: boolean }> {
  if (action === 'complete') {
    if (!telemetry || !Number.isFinite(telemetry.head_after) || telemetry.head_after < 0 || !Number.isFinite(telemetry.drive_minutes) || telemetry.drive_minutes <= 0)
      throw new HttpRejectionError(422, 'Completing a herding move requires explicit head_after and positive drive_minutes telemetry.')
  }
  const baseUrl = normalizeFarmUrl(profile.url)
  const res = await fetchWithTimeout(`${baseUrl}/api/herding/${encodeURIComponent(String(moveId))}/${action}`, {
    method: 'POST',
    headers: { ...authHeaders(profile), 'Content-Type': 'application/json' },
    ...(telemetry ? { body: JSON.stringify(telemetry) } : {}),
  })
  if (!res.ok) {
    const body = await res.json().catch(() => ({})) as { message?: string, detail?: string }
    throw new HttpRejectionError(res.status, body.detail || body.message || `Could not ${action} herding move (HTTP ${res.status}).`)
  }
  return { ok: true }
}

export function computeReadinessScore(detections: FarmDetection[], flights: FarmFlight[]): number {
  const open = detections.filter(d => d.status === 'open')
  const high = open.filter(d => d.severity === 'high' || d.severity === 'critical').length
  const med = open.filter(d => d.severity === 'medium').length
  const penalty = Math.min(60, high * 12 + med * 5 + Math.max(0, open.length - high - med) * 2)
  const bonus = flights.some(f => f.status === 'complete') ? 4 : 0
  return Math.max(20, Math.min(100, 100 - penalty + bonus))
}

export function formatCount(value: number): string {
  const n = Number(value) || 0
  if (n >= 1_000_000)
    return `${(n / 1_000_000).toFixed(1)}M`
  if (n >= 1000)
    return `${(n / 1000).toFixed(1)}k`
  return String(Math.round(n))
}

export function formatHectares(value: number): string {
  const n = Number(value) || 0
  if (n === 0)
    return '0 ha'
  return `${n >= 10 ? Math.round(n) : Number(n.toFixed(1))} ha`
}

export function maskToken(token: string): string {
  const clean = String(token || '').trim()
  if (!clean)
    return 'Demo mode (no token)'
  if (clean.length <= 10)
    return '••••••••'
  return `${clean.slice(0, 6)}••••${clean.slice(-4)}`
}

export function sortDetections(items: FarmDetection[], mode: DetectionSortMode): FarmDetection[] {
  const rank = (sev: string): number => {
    const s = sev.toLowerCase()
    if (s === 'critical' || s === 'high')
      return 3
    if (s === 'medium')
      return 2
    return 1
  }
  return [...items].sort((a, b) => {
    if (mode === 'severity')
      return rank(b.severity) - rank(a.severity) || b.id - a.id
    if (mode === 'field')
      return a.field.localeCompare(b.field) || b.id - a.id
    return b.id - a.id
  })
}

export function buildFieldDigestMarkdown(
  detections: FarmDetection[],
  meta: { farmName: string, hostUrl: string, filterLabel: string },
): string {
  const lines = [
    `# ${meta.farmName} - Field Detections (${meta.filterLabel})`,
    `Source: ${meta.hostUrl}`,
    '',
  ]
  for (const d of detections.slice(0, 25))
    lines.push(`- [${d.severity.toUpperCase()}] ${d.label} (${d.kind}) in ${d.field} - ${d.status} (${d.foundOn || 'recent'})`)
  return lines.join('\n')
}

export function readEventText(ev: unknown): string {
  if (typeof ev === 'string')
    return ev
  if (ev && typeof ev === 'object') {
    const rec = ev as Record<string, any>
    if (typeof rec.value === 'string')
      return rec.value
    if (typeof rec.text === 'string')
      return rec.text
    if (typeof rec.target?.value === 'string')
      return rec.target.value
  }
  return ''
}

export function openExternalUrl(url: string): void {
  const target = String(url || '').trim()
  // eslint-disable-next-line no-control-regex
  if (!target || /[\u0000-\u001F\u007F]/.test(target))
    return
  try {
    const parsed = new URL(target)
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'mailto:')
      return
    if (parsed.protocol === 'https:' && (parsed.username || parsed.password))
      return
    const craft = (globalThis as Record<string, any>).craft
    if (typeof craft?.shell?.openExternal === 'function') {
      void craft.shell.openExternal(parsed.toString())
      return
    }
    if (typeof craft?.desktop?.openExternal === 'function') {
      void craft.desktop.openExternal(parsed.toString())
      return
    }
    if (typeof craft?.linking?.openURL === 'function') {
      void craft.linking.openURL(parsed.toString())
      return
    }
  }
  catch {}
}

export function triggerHaptic(kind: 'selection' | 'success' | 'error' = 'selection'): void {
  try {
    const haptics = (globalThis as Record<string, any>).craft?.haptics
    if (typeof haptics?.trigger === 'function')
      void haptics.trigger(kind)
    else if (typeof haptics?.impact === 'function')
      void haptics.impact(kind === 'error' ? 'heavy' : 'light')
  }
  catch {}
}

export function openOpenFarmSettings(pane?: string): boolean {
  return openNativeSettingsWindow('Open Farming', pane)
}

export interface FarmSecurityOverview {
  mode: string
  metrics: {
    sensorsOnline: number
    sensorsTotal: number
    openIncidents: number
    legalHolds: number
    purgedCount: number
    complianceReady: boolean
  }
  incidents: Array<{
    id: number
    threatKind: string
    subject: string
    severity: string
    escalationTier: number
    status: string
    zoneLabel: string
    summary: string
  }>
}

const ISLAND_CACHE_KEY_PREFIX = 'openfarming.island.snapshot.v2'

function islandCacheKey(profile?: FarmProfile | null): string {
  return `${ISLAND_CACHE_KEY_PREFIX}:${offlineQueueScope(profile)}`
}

export function cacheIslandSnapshot(snapshot: Record<string, unknown>, profile?: FarmProfile | null): void {
  try {
    writeCraftStorage(islandCacheKey(profile), JSON.stringify(snapshot))
  }
  catch {}
}

export function loadCachedIslandSnapshot(profile?: FarmProfile | null): Record<string, unknown> | null {
  try {
    const raw = readCraftStorage(islandCacheKey(profile))
    return typeof raw === 'string' ? JSON.parse(raw) as Record<string, unknown> : null
  }
  catch {
    return null
  }
}

export async function fetchFarmSecurity(profile: FarmProfile, signal?: AbortSignal): Promise<FarmSecurityOverview | null> {
  const base = normalizeFarmUrl(profile.url)
  const headers: Record<string, string> = { Accept: 'application/json' }
  if (profile.token)
    headers.Authorization = `Bearer ${profile.token}`
  const res = await fetchWithTimeout(`${base}/api/security${farmQuerySuffix(profile)}`, { headers, signal })
  if (!res.ok)
    throw new HttpRejectionError(res.status, `Security refresh failed (HTTP ${res.status}).`)
  const json = await res.json().catch(() => null) as { data?: FarmSecurityOverview } | null
  return json?.data ?? null
}

export async function setFarmSecurityMode(profile: FarmProfile, mode: string): Promise<void> {
  const base = normalizeFarmUrl(profile.url)
  const headers: Record<string, string> = { 'Content-Type': 'application/json', 'Accept': 'application/json' }
  if (profile.token)
    headers.Authorization = `Bearer ${profile.token}`
  const body: Record<string, unknown> = { mode }
  if (Number.isSafeInteger(profile.farmId) && Number(profile.farmId) > 0)
    body.farm_id = Number(profile.farmId)
  const res = await fetchWithTimeout(`${base}/api/security/mode`, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  })
  if (!res.ok) {
    const reply = await res.json().catch(() => ({})) as { message?: string, detail?: string }
    throw new HttpRejectionError(res.status, reply.detail || reply.message || 'the server refused the change.')
  }
}

export interface EmergencyHaltResult {
  ok: boolean
  status: number
  message: string
}

export async function triggerFleetEmergencyHaltDetailed(profile: FarmProfile, reason: string): Promise<EmergencyHaltResult> {
  const base = normalizeFarmUrl(profile.url)
  const headers: Record<string, string> = { 'Content-Type': 'application/json', 'Accept': 'application/json' }
  if (profile.token)
    headers.Authorization = `Bearer ${profile.token}`
  const res = await fetchWithTimeout(`${base}/api/emergency/halt`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ reason, ...profileFarmBody(profile) }),
  })
  const body = await res.json().catch(() => ({})) as { message?: string, detail?: string, error?: string }
  if (!res.ok) {
    return {
      ok: false,
      status: res.status,
      message: body.detail || body.message || body.error || `Emergency Halt rejected (HTTP ${res.status}).`,
    }
  }
  return {
    ok: true,
    status: res.status,
    message: body.message || 'Fleet Emergency Halt issued across holding.',
  }
}

export async function triggerFleetEmergencyHalt(profile: FarmProfile, reason: string): Promise<boolean> {
  const result = await triggerFleetEmergencyHaltDetailed(profile, reason)
  return result.ok
}

/** The solo tasks a lone-worker shift can be started for, as the server knows them. */
export const NATIVE_SOLO_TASKS = [
  { value: 'remote_pasture_fencing', label: 'Fencing' },
  { value: 'forestry_chainsaw', label: 'Chainsaw' },
  { value: 'night_harvest', label: 'Night harvest' },
  { value: 'slurry_pit_work', label: 'Slurry pit' },
  { value: 'silo_maintenance', label: 'Silo' },
] as const

export interface NativeLoneWorkerSetup {
  taskType: string
  locationLabel: string
  ropsAndPtoChecked: boolean
  gasMonitorActive: boolean
}

/**
 * What still stops a lone-worker shift from starting, or null when the worker
 * has named the task and place and ticked the checklist themself.
 */
export function nativeLoneWorkerSetupGap(setup: NativeLoneWorkerSetup): string | null {
  if (!NATIVE_SOLO_TASKS.some(task => task.value === setup.taskType))
    return 'Choose the task first.'
  if (!setup.locationLabel.trim())
    return 'Say where you will be working.'
  if (!setup.ropsAndPtoChecked)
    return 'Check the rollover protection and PTO guard, then tick it.'
  if ((setup.taskType === 'slurry_pit_work' || setup.taskType === 'silo_maintenance') && !setup.gasMonitorActive)
    return 'Slurry pit and silo work need a gas monitor.'
  return null
}

export async function submitNativeLoneWorkerOp(
  profile: FarmProfile,
  payload: Record<string, unknown>,
): Promise<{ ok: boolean, status?: number, data?: any, error?: string }> {
  const base = normalizeFarmUrl(profile.url)
  const headers: Record<string, string> = { 'Content-Type': 'application/json', 'Accept': 'application/json' }
  if (profile.token)
    headers.Authorization = `Bearer ${profile.token}`
  const res = await fetchWithTimeout(`${base}/api/security/lone-worker`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ ...profileFarmBody(profile), ...payload }),
  })
  const body = await res.json().catch(() => ({})) as { ok?: boolean, data?: any, detail?: string, message?: string }
  if (!res.ok)
    return { ok: false, status: res.status, error: body.detail || body.message || `Lone-worker request failed (HTTP ${res.status}).` }
  return { ok: true, status: res.status, data: body.data }
}

/**
 * The shift this person has running on the holding, whichever device started
 * it: its id, '' when there is none, or null when the server does not say.
 */
export async function fetchOwnLoneWorkerShift(profile: FarmProfile): Promise<string | null> {
  const res = await submitNativeLoneWorkerOp(profile, { operation: 'list' })
  const worker = String(res.data?.worker ?? '').trim().toLowerCase()
  if (!res.ok || !worker || !Array.isArray(res.data?.sessions))
    return null
  const own = (res.data.sessions as Array<{ id: string, workerId: string, status: string }>)
    .findLast(session => session.status !== 'closed' && session.workerId.trim().toLowerCase() === worker)
  return own?.id ?? ''
}

export async function fetchNativeBreakGlass(profile: FarmProfile): Promise<Array<Record<string, any>>> {
  const base = normalizeFarmUrl(profile.url)
  const headers: Record<string, string> = { Accept: 'application/json' }
  if (profile.token)
    headers.Authorization = `Bearer ${profile.token}`
  const res = await fetchWithTimeout(`${base}/api/security/break-glass${farmQuerySuffix(profile)}`, { headers })
  if (!res.ok)
    return []
  const body = await res.json().catch(() => ({})) as { data?: { grants?: Array<Record<string, any>> } }
  return Array.isArray(body.data?.grants) ? body.data.grants : []
}

export async function requestNativeBreakGlass(
  profile: FarmProfile,
  scope: string,
  justification: string,
  durationMinutes = 30,
): Promise<{ ok: boolean, error?: string }> {
  const base = normalizeFarmUrl(profile.url)
  const headers: Record<string, string> = { 'Content-Type': 'application/json', 'Accept': 'application/json' }
  if (profile.token)
    headers.Authorization = `Bearer ${profile.token}`
  const res = await fetchWithTimeout(`${base}/api/security/break-glass`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ scope, justification, durationMinutes, ...profileFarmBody(profile) }),
  })
  const body = await res.json().catch(() => ({})) as { detail?: string, message?: string }
  if (!res.ok)
    return { ok: false, error: body.detail || body.message || `Break-glass request failed (HTTP ${res.status}).` }
  return { ok: true }
}

export interface NativeFleetSummary {
  farm: string
  airworthyCount: number
  groundedCount: number
  assets: Array<{
    serial: string
    name: string
    status: string
    dispatchPermitted: boolean
    blockingReasons: string[]
    warnings: string[]
  }>
}

export async function fetchFarmFleetSummary(profile: FarmProfile, signal?: AbortSignal): Promise<NativeFleetSummary | null> {
  const base = normalizeFarmUrl(profile.url)
  const headers: Record<string, string> = { Accept: 'application/json' }
  if (profile.token)
    headers.Authorization = `Bearer ${profile.token}`
  const res = await fetchWithTimeout(`${base}/api/fleet/summary${farmQuerySuffix(profile)}`, { headers, signal })
  if (!res.ok)
    return null
  const json = await res.json().catch(() => null) as { data?: Record<string, any> } | null
  const raw = json?.data
  if (!raw)
    return null
  const rawAssets: Array<Record<string, any>> = Array.isArray(raw.assets) ? raw.assets : []
  const assets = rawAssets.map((a) => {
    const aw = a.airworthiness ?? {}
    return {
      serial: String(a.serial ?? ''),
      name: String(a.name ?? a.serial ?? 'Asset'),
      status: String(a.status ?? aw.status ?? 'unknown'),
      dispatchPermitted: Boolean(a.dispatchPermitted ?? aw.dispatchPermitted ?? false),
      blockingReasons: Array.isArray(a.blockingReasons) ? a.blockingReasons : (Array.isArray(aw.blockingReasons) ? aw.blockingReasons : []),
      warnings: Array.isArray(a.warnings) ? a.warnings : (Array.isArray(aw.warnings) ? aw.warnings : []),
    }
  })
  const airworthyCount = typeof raw.airworthyCount === 'number'
    ? raw.airworthyCount
    : assets.filter(a => a.dispatchPermitted).length
  const groundedCount = typeof raw.groundedCount === 'number'
    ? raw.groundedCount
    : assets.length - airworthyCount
  return {
    farm: String(raw.farm ?? profile.name ?? 'Holding'),
    airworthyCount,
    groundedCount,
    assets,
  }
}

const OFFLINE_QUEUE_KEY_PREFIX = 'openfarm.native.offlineQueue.v2'

export interface QueuedOfflineMutation {
  idempotencyKey: string
  path: string
  body: Record<string, unknown>
  queuedAt: string
  profileScope?: string
}

function offlineQueueScope(profile?: FarmProfile | null): string {
  const resolved = profile ?? activeProfile()
  if (!resolved)
    return 'default'
  const base = normalizeFarmUrl(resolved.url).toLowerCase()
  const farmPart = Number.isSafeInteger(resolved.farmId) && Number(resolved.farmId) > 0 ? `:farm=${resolved.farmId}` : ''
  return `${resolved.id}@${base}${farmPart}`
}

function offlineQueueKey(profile?: FarmProfile | null): string {
  return `${OFFLINE_QUEUE_KEY_PREFIX}:${offlineQueueScope(profile)}`
}

function readOfflineQueue(profile?: FarmProfile | null): QueuedOfflineMutation[] {
  try {
    const parsed = JSON.parse(readCraftStorage(offlineQueueKey(profile)) || '[]')
    return Array.isArray(parsed) ? parsed as QueuedOfflineMutation[] : []
  }
  catch {
    return []
  }
}

function writeOfflineQueue(items: QueuedOfflineMutation[], profile?: FarmProfile | null): void {
  writeCraftStorage(offlineQueueKey(profile), JSON.stringify(items))
}

export function pendingOfflineMutationCount(profile?: FarmProfile | null): number {
  return readOfflineQueue(profile).length
}

/** Queue an action to send later. Throws when this device could not store it. */
export function enqueueOfflineMutation(
  path: string,
  body: Record<string, unknown>,
  profile?: FarmProfile | null,
): QueuedOfflineMutation {
  const queue = readOfflineQueue(profile)
  const waiting = queue.find(item => item.path === path && JSON.stringify(item.body) === JSON.stringify(body))
  if (waiting)
    return waiting
  const item: QueuedOfflineMutation = {
    idempotencyKey: `of-q-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`,
    path,
    body,
    queuedAt: new Date().toISOString(),
    profileScope: offlineQueueScope(profile),
  }
  writeOfflineQueue([...queue, item], profile)
  if (!readOfflineQueue(profile).some(saved => saved.idempotencyKey === item.idempotencyKey))
    throw new Error('This device could not save the action.')
  return item
}

/** Whether sending the same request again later can still succeed. */
function isWorthRetrying(status: number): boolean {
  return status >= 500 || status === 408 || status === 429
}

/**
 * After an abort that did not go through: queue it when a retry can help, and
 * say plainly that nothing has been stopped yet.
 */
export function queueHerdingAbort(profile: FarmProfile, moveId: number, err: unknown): string {
  if (err instanceof HttpRejectionError && !isWorthRetrying(err.status))
    return `Move #${moveId} was not aborted. ${err.message}`
  const stopByHand = 'The flight has NOT been stopped from here. Stop it with the controller or the emergency stop.'
  try {
    enqueueOfflineMutation(`/api/herding/${moveId}/abort`, {}, profile)
  }
  catch {
    const lost = `The server did not confirm the abort of move #${moveId}, and this device could not save it to retry. ${stopByHand}`
    tellFarmer('Abort not confirmed', lost)
    return lost
  }
  const waiting = `The server did not confirm the abort of move #${moveId}. ${stopByHand} This app keeps retrying while it is open.`
  tellFarmer('Abort not confirmed', waiting)
  return waiting
}

function describeMutation(item: QueuedOfflineMutation): string {
  const abort = /^\/api\/herding\/(\d+)\/abort$/.exec(item.path)
  return abort ? `The queued abort of move #${abort[1]}` : `The queued action ${item.path}`
}

/** Show a message over whichever screen is open. */
function tellFarmer(title: string, message: string): void {
  try {
    void (globalThis as Record<string, any>).craft?.dialog?.alert?.({ title, message })?.catch?.(() => {})
  }
  catch {}
}

const refusalsTold = new Set<string>()

export interface OfflineFlushSummary {
  flushed: number
  dropped: number
  remaining: number
  errors: string[]
}

const offlineFlushLocks = new Map<string, Promise<OfflineFlushSummary>>()

export async function flushOfflineMutations(profile: FarmProfile): Promise<OfflineFlushSummary> {
  const expectedScope = offlineQueueScope(profile)
  const existingLock = offlineFlushLocks.get(expectedScope)
  if (existingLock)
    return await existingLock

  const run = (async (): Promise<OfflineFlushSummary> => {
    const queue = readOfflineQueue(profile)
    if (queue.length === 0)
      return { flushed: 0, dropped: 0, remaining: 0, errors: [] }

    const base = normalizeFarmUrl(profile.url)
    const remaining: QueuedOfflineMutation[] = []
    const processedKeys = new Set(queue.map(q => q.idempotencyKey))
    const errors: string[] = []
    const outcomes: string[] = []
    let flushed = 0
    let dropped = 0

    for (const item of queue) {
      // Defense-in-depth: never replay a mutation queued under a different holding/server profile.
      if (item.profileScope && item.profileScope !== expectedScope) {
        remaining.push(item)
        continue
      }
      try {
        const headers: Record<string, string> = {
          'Content-Type': 'application/json',
          'Accept': 'application/json',
          'Idempotency-Key': item.idempotencyKey,
        }
        if (profile.token)
          headers.Authorization = `Bearer ${profile.token}`
        const res = await fetchWithTimeout(`${base}${item.path}`, {
          method: 'POST',
          headers,
          body: JSON.stringify(item.body),
        })
        if (res.ok) {
          flushed += 1
          outcomes.push(`${describeMutation(item)} has now reached the server.`)
        }
        else if (res.status === 401 || res.status === 403) {
          remaining.push(item)
          errors.push(`${item.path}: deferred (HTTP ${res.status})`)
          if (!refusalsTold.has(item.idempotencyKey)) {
            refusalsTold.add(item.idempotencyKey)
            outcomes.push(`${describeMutation(item)} is still waiting: the server refused this sign-in. Sign in again to send it.`)
          }
        }
        else if (isWorthRetrying(res.status)) {
          remaining.push(item)
          errors.push(`${item.path}: deferred (HTTP ${res.status})`)
        }
        else {
          // The server will never accept it (404, 409, 422), so stop retrying and say so.
          const reply = await res.json().catch(() => null) as { message?: string } | null
          dropped += 1
          errors.push(`${item.path}: rejected (HTTP ${res.status})`)
          outcomes.push(`${describeMutation(item)} was not accepted: ${(reply?.message || `HTTP ${res.status}`).replace(/\.$/, '')}. Check the flight now.`)
        }
      }
      catch (err) {
        remaining.push(item)
        errors.push(`${item.path}: ${err instanceof Error ? err.message : 'network error'}`)
      }
    }

    // Merge any items enqueued concurrently while this flush was in flight.
    const latestQueue = readOfflineQueue(profile)
    const concurrentAdditions = latestQueue.filter(item => !processedKeys.has(item.idempotencyKey))
    const merged = [...remaining, ...concurrentAdditions]
    writeOfflineQueue(merged, profile)
    if (outcomes.length > 0)
      tellFarmer('Queued actions', outcomes.join(' '))
    return { flushed, dropped, remaining: merged.length, errors }
  })()

  offlineFlushLocks.set(expectedScope, run)
  try {
    return await run
  }
  finally {
    offlineFlushLocks.delete(expectedScope)
  }
}

const OFFLINE_RETRY_MS = 15_000

/**
 * Keep sending queued actions while the app is open: on a timer and as soon as
 * the network returns, for every saved holding and not only the open one.
 * `onSettled` runs when an action was delivered or refused. Returns the stop.
 */
export function startOfflineRetry(onSettled: () => void = () => {}): () => void {
  const retry = async (): Promise<void> => {
    for (const profile of loadProfiles().profiles) {
      if (pendingOfflineMutationCount(profile) === 0)
        continue
      const { flushed, dropped } = await flushOfflineMutations(profile)
      if (flushed + dropped > 0)
        onSettled()
    }
  }
  const timer = setInterval(() => void retry(), OFFLINE_RETRY_MS)
  const network = (globalThis as Record<string, any>).craft?.network
  const stopNetwork = network?.onChange?.((status: { isConnected?: boolean }) => {
    if (status?.isConnected)
      void retry()
  })
  void retry()
  return () => {
    clearInterval(timer)
    if (typeof stopNetwork === 'function')
      stopNetwork()
  }
}

export interface NativeBriefingItem {
  category: string
  severity: 'ok' | 'advisory' | 'block'
  headline: string
  recommendation: string
  citation: string
}

export interface NativeMorningBriefing {
  farmName: string
  overallStatus: 'all_clear' | 'advisories_present' | 'safety_blocks_active'
  summary: string
  items: NativeBriefingItem[]
  generatedAt: string
}

function nativeAuthHeaders(profile: FarmProfile, json = true): Record<string, string> {
  const headers: Record<string, string> = { Accept: 'application/json' }
  if (json)
    headers['Content-Type'] = 'application/json'
  if (profile.token)
    headers.Authorization = `Bearer ${profile.token}`
  return headers
}

export async function fetchGroundedMorningBriefing(
  profile: FarmProfile,
  options: { fieldId?: number, ambientTempC?: number, relativeHumidityPct?: number, question?: string } = {},
): Promise<NativeMorningBriefing | null> {
  const base = normalizeFarmUrl(profile.url)
  const res = await fetchWithTimeout(`${base}/api/agronomy/briefing`, {
    method: 'POST',
    headers: nativeAuthHeaders(profile, true),
    body: JSON.stringify({ ...profileFarmBody(profile), ...options }),
  })
  if (!res.ok)
    return null
  const json = await res.json().catch(() => null) as { data?: NativeMorningBriefing } | null
  return json?.data ?? null
}

export async function fetchPhiReiClearance(
  profile: FarmProfile,
  fieldId = 1,
  activity: 'human_scout' | 'livestock_graze' | 'harvest' = 'livestock_graze',
): Promise<Record<string, unknown> | null> {
  const base = normalizeFarmUrl(profile.url)
  const res = await fetchWithTimeout(`${base}/api/agronomy/phi-rei?field_id=${fieldId}&activity=${activity}${farmQueryAppend(profile)}`, {
    headers: nativeAuthHeaders(profile, false),
  })
  if (!res.ok)
    return null
  const json = await res.json().catch(() => null) as { data?: Record<string, unknown> } | null
  return json?.data ?? null
}

export async function fetchVeterinaryClearance(
  profile: FarmProfile,
  herdId = 1,
  activity: 'milk_delivery' | 'slaughter_dispatch' = 'milk_delivery',
): Promise<Record<string, unknown> | null> {
  const base = normalizeFarmUrl(profile.url)
  const res = await fetchWithTimeout(`${base}/api/herding/veterinary?herd_id=${herdId}&activity=${activity}${farmQueryAppend(profile)}`, {
    headers: nativeAuthHeaders(profile, false),
  })
  if (!res.ok)
    return null
  const json = await res.json().catch(() => null) as { data?: Record<string, unknown> } | null
  return json?.data ?? null
}

export async function fetchRegionalAdvisories(
  profile: FarmProfile,
  lat: number,
  lon: number,
): Promise<Record<string, unknown> | null> {
  const base = normalizeFarmUrl(profile.url)
  const res = await fetchWithTimeout(`${base}/api/security/regional-advisory?lat=${lat}&lon=${lon}${farmQueryAppend(profile)}`, {
    headers: nativeAuthHeaders(profile, false),
  })
  if (!res.ok)
    return null
  const json = await res.json().catch(() => null) as { data?: Record<string, unknown> } | null
  return json?.data ?? null
}

export async function requestFeuerwehrEmergencyPass(
  profile: FarmProfile,
  options: {
    responderKind?: 'fire_brigade' | 'emergency_vet' | 'police'
    /** The gate the farmer named. Responders drive to it, so nothing is assumed. */
    gateLabel: string
    gateLat?: number
    gateLon?: number
    waterSourceNote?: string
  },
): Promise<{ id: string, url: string, expiresAt?: string }> {
  const base = normalizeFarmUrl(profile.url)
  const res = await fetchWithTimeout(`${base}/api/security/emergency-pass`, {
    method: 'POST',
    headers: nativeAuthHeaders(profile, true),
    body: JSON.stringify({
      ...profileFarmBody(profile),
      responder_kind: options.responderKind ?? 'fire_brigade',
      gate_label: options.gateLabel,
      ...(options.gateLat !== undefined ? { gate_lat: options.gateLat } : {}),
      ...(options.gateLon !== undefined ? { gate_lon: options.gateLon } : {}),
      ...(options.waterSourceNote ? { water_source_note: options.waterSourceNote } : {}),
    }),
  })
  const json = await res.json().catch(() => null) as { message?: string, data?: { id?: string, url?: string, expiresAt?: string } } | null
  if (!res.ok || !json?.data?.url || !json.data.id)
    throw new HttpRejectionError(res.status, json?.message || 'the pass was not issued.')
  return { id: json.data.id, url: json.data.url, expiresAt: json.data.expiresAt }
}

/** End a responder pass now. Its link stops working for everyone who has it. */
export async function revokeEmergencyPass(profile: FarmProfile, passId: string): Promise<void> {
  const res = await fetchWithTimeout(`${normalizeFarmUrl(profile.url)}/api/security/emergency-pass/${encodeURIComponent(passId)}/revoke`, {
    method: 'POST',
    headers: nativeAuthHeaders(profile, true),
    body: JSON.stringify(profileFarmBody(profile)),
  })
  // A pass the server no longer has cannot be opened either.
  if (!res.ok && res.status !== 404)
    throw new HttpRejectionError(res.status, 'the pass was not ended.')
}
