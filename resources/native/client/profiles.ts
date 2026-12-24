/** The accounts this app knows: their addresses, holdings and sign-in tokens, kept in the system keychain where there is one. */

import { notifyOtherWindows, postSaveLocalProject, postSelectLocalProject, readCraftStorage, writeCraftStorage } from '../desktop-sync'

export const DEFAULT_OPENFARM_URL = 'https://openfarm.ing'

const STORE_KEY = 'openfarm.native.profiles.v1'

const TOKEN_KEY_PREFIX = 'openfarm.native.token.v1.'

export const REFRESH_KEY_PREFIX = 'openfarm.native.refresh.v1.'

/** One holding an account can open, as the app remembers it between loads. */
export interface FarmHolding {
  id: number
  name: string
}

export interface FarmProfile {
  id: string
  name: string
  url: string
  token: string
  farm?: string
  /** The holding picked on this device. See `chosenHoldingId`. */
  farmId?: number
  /** Every holding the account can open, from the last live load. Missing until there was one. */
  farms?: FarmHolding[]
  source?: 'saved' | 'stacks' | 'env' | 'default'
  localPath?: string
  updatedAt?: string
}

export const isRowId = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) > 0

/** The holding the farmer picked, or the only one the account has. Null while they still have to pick. */
export function chosenHoldingId(profile: FarmProfile): number | null {
  const farms = profile.farms ?? []
  if (isRowId(profile.farmId) && (farms.length === 0 || farms.some(farm => farm.id === profile.farmId)))
    return profile.farmId
  return farms.length === 1 ? farms[0]!.id : null
}

/** The holding on screen: the chosen one, or the first, which is the one the server answers with. */
export function shownHoldingId(profile: FarmProfile): number | null {
  return chosenHoldingId(profile) ?? profile.farms?.[0]?.id ?? null
}

export function needsHoldingChoice(profile: FarmProfile): boolean {
  return (profile.farms?.length ?? 0) > 1 && chosenHoldingId(profile) === null
}

/** Without a sign-in the apps show the public demo farm. */
export function isSampleProfile(profile: FarmProfile): boolean {
  return !profile.token
}

export function farmQuerySuffix(profile: FarmProfile): string {
  const id = shownHoldingId(profile)
  return id === null ? '' : `?farm_id=${id}`
}

function farmQueryAppend(profile: FarmProfile): string {
  return farmQuerySuffix(profile).replace('?', '&')
}

/** Goes with every write, so it reaches the holding on screen and no other. */
export function profileFarmBody(profile: FarmProfile): { farm_id?: number } {
  const id = shownHoldingId(profile)
  return id === null ? {} : { farm_id: id }
}

export interface FarmProfileStore {
  activeId: string
  profiles: FarmProfile[]
}

export function defaultProfile(): FarmProfile {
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

/**
 * The server behind an address as somebody typed it. No address means Open
 * Farming's own server; one that cannot be used is an error, because a
 * password must never go to a server the farmer did not name.
 */
export function parseFarmUrl(raw: string): string {
  const trimmed = String(raw || '').trim()
  if (!trimmed)
    return DEFAULT_OPENFARM_URL
  let parsed: URL
  try {
    parsed = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`)
  }
  catch {
    throw new Error('That is not a server address. Use one like https://openfarm.ing.')
  }
  if (parsed.username || parsed.password)
    throw new Error('Leave the user name and password out of the server address.')
  if (parsed.protocol === 'https:' || (parsed.protocol === 'http:' && LOOPBACK_HOSTS.has(parsed.hostname.toLowerCase())))
    return parsed.origin
  if (parsed.protocol === 'http:')
    return `https://${parsed.host}`
  throw new Error('That is not a server address. Use one like https://openfarm.ing.')
}

/** A stored address for showing on screen. Requests and sign-in use `parseFarmUrl`, which never falls back. */
export function normalizeFarmUrl(raw: string): string {
  try {
    return parseFarmUrl(raw)
  }
  catch {
    return DEFAULT_OPENFARM_URL
  }
}

interface SecureStorage {
  getSync: (key: string) => string | null
  set: (key: string, value: string) => Promise<unknown>
  remove: (key: string) => Promise<unknown>
}

/** The platform's keychain, where this app runs in a host that has one. */
export function secureStorage(): SecureStorage | null {
  const store = (globalThis as Record<string, any>).craft?.secureStorage
  return typeof store?.getSync === 'function' && typeof store?.set === 'function' && typeof store?.remove === 'function' ? store : null
}

function readSecure(key: string): string {
  try {
    return String(secureStorage()?.getSync(key) ?? '')
  }
  catch {
    return ''
  }
}

/** Put a secret in the keychain (an empty one clears it). True only once it reads back. */
export async function writeSecure(key: string, value: string): Promise<boolean> {
  const store = secureStorage()
  if (!store)
    return false
  try {
    await (value ? store.set(key, value) : store.remove(key))
  }
  catch {}
  return readSecure(key) === value
}

export const secureToken = (id: string): string => readSecure(`${TOKEN_KEY_PREFIX}${id}`)

export const writeSecureToken = (id: string, token: string): Promise<boolean> => writeSecure(`${TOKEN_KEY_PREFIX}${id}`, token)

/**
 * What renews a sign-in once its token runs out. It lives in the keychain
 * only: without one, the farmer signs in again when the token expires.
 */
export const refreshTokens = new Map<string, string>()

export const refreshTokenOf = (id: string): string => refreshTokens.get(id) ?? readSecure(`${REFRESH_KEY_PREFIX}${id}`)

export function keepRefreshToken(id: string, refreshToken: string): void {
  refreshTokens.set(id, refreshToken)
  void writeSecure(`${REFRESH_KEY_PREFIX}${id}`, refreshToken).then((stored) => {
    // Read from the keychain from now on, so another window's newer one counts.
    if (stored && refreshTokens.get(id) === refreshToken)
      refreshTokens.delete(id)
  })
}

/** Tokens on their way to the keychain. They are used from here and never written in plain text. */
export const tokensInTransit = new Map<string, string>()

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

export function saveStore(store: FarmProfileStore): void {
  const profiles = store.profiles.map(p => tokensInTransit.has(p.id) || (p.token && secureToken(p.id) === p.token) ? { ...p, token: '' } : p)
  writeCraftStorage(STORE_KEY, JSON.stringify({ ...store, profiles }))
}

/** Keep a new token in the keychain, or in plain storage when the keychain cannot take it. */
export async function keepToken(id: string, token: string): Promise<void> {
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
  refreshToken?: string
  farm?: string
  name?: string
}): FarmProfile {
  const store = loadProfiles()
  const url = parseFarmUrl(input.url)
  const host = url.replace(/^https?:\/\//i, '').replace(/[^\w.-]+/g, '-')
  const farm = (input.farm || '').trim()
  const name = (input.name || '').trim() || farm || host
  const slug = (farm || name || 'default').toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-|-$/g, '') || 'default'
  const id = `openfarming:${host}:${slug}`
  const before = store.profiles.find(p => p.id === id)
  const profile: FarmProfile = {
    id,
    name,
    url,
    token: input.token.trim(),
    ...(farm ? { farm } : {}),
    // Signing in again keeps the holding that was picked.
    ...(before?.farmId ? { farmId: before.farmId } : {}),
    ...(before?.farms ? { farms: before.farms } : {}),
    source: 'saved',
    updatedAt: new Date().toISOString(),
  }
  store.profiles = [...store.profiles.filter(p => p.id !== id), profile]
  store.activeId = id
  if (secureStorage())
    tokensInTransit.set(id, profile.token)
  saveStore(store)
  keepRefreshToken(id, input.refreshToken?.trim() ?? '')
  void postSaveLocalProject({ url, farm, name })
  // The other windows read the token from storage, so tell them once it is there.
  void (secureStorage() ? keepToken(id, profile.token) : Promise.resolve())
    .then(() => notifyOtherWindows({ type: 'of:sync', reason: 'save' }))
  return profile
}

export function updateStoredProfile(id: string, change: (profile: FarmProfile) => FarmProfile): FarmProfile | null {
  const store = loadProfiles()
  const stored = store.profiles.find(p => p.id === id)
  if (!stored)
    return null
  const next = change(stored)
  store.profiles = store.profiles.map(p => p.id === id ? next : p)
  saveStore(store)
  return next
}

/** Open another of the account's holdings. The choice is kept per sign-in, on this device. */
export function chooseHolding(profileId: string, farmId: number): FarmProfile | null {
  const next = updateStoredProfile(profileId, profile => ({ ...profile, farmId }))
  if (next)
    notifyOtherWindows({ type: 'of:sync', reason: 'holding' })
  return next
}

/** Remember which holdings the account can open, and drop a choice it can no longer open. */
export function rememberHoldings(profile: FarmProfile, farms: FarmHolding[]): void {
  const held = farms.map(farm => ({ id: Number(farm.id), name: String(farm.name) }))
  const stored = loadProfiles().profiles.find(p => p.id === profile.id)
  if (!stored || JSON.stringify(stored.farms) === JSON.stringify(held))
    return
  updateStoredProfile(profile.id, ({ farmId, ...rest }) => ({ ...rest, farms: held, ...(held.some(farm => farm.id === farmId) ? { farmId } : {}) }))
}

/** The sign-in as stored now: a screen may still hold the profile from before it was renewed. */
export function currentToken(profile: FarmProfile): string {
  return loadProfiles().profiles.find(p => p.id === profile.id)?.token || profile.token
}

export function maskToken(token: string): string {
  const clean = String(token || '').trim()
  if (!clean)
    return 'Demo mode (no token)'
  if (clean.length <= 10)
    return '••••••••'
  return `${clean.slice(0, 6)}••••${clean.slice(-4)}`
}
