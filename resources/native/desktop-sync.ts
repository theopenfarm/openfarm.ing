export interface LocalDiscoveryProfile {
  id: string
  name: string
  url: string
  token: string
  farm?: string
  source?: 'saved' | 'stacks' | 'env' | 'default'
  localPath?: string
  envFile?: string
  updatedAt?: string
  createdAt?: string
}

export interface LocalDiscoverySnapshot {
  profiles: LocalDiscoveryProfile[]
  activeProfileId: string
  scanRoots: string[]
  autoScan: boolean
  refreshIntervalSec: number
  stacksRegistryPath: string
  stacksRegistryExists: boolean
  scannedAt: string
  agentAvailable: boolean
}

const REFRESH_KEY = 'openfarm.native.refreshIntervalSec.v1'

function craftHandle(): any {
  return (globalThis as Record<string, any>).craft ?? null
}

function nativeBridge(): Record<string, any> | null {
  return (globalThis as Record<string, any>).__stxNativeBridge ?? null
}

export function readCraftStorage(key: string): string | null {
  try {
    const craft = craftHandle()
    if (typeof craft?.storage?.getSync === 'function') {
      const val = craft.storage.getSync(key)
      if (typeof val === 'string' && val.length > 0)
        return val
      if (val && typeof val === 'object')
        return JSON.stringify(val)
    }
    if (typeof craft?.storage?.get === 'function') {
      const val = craft.storage.get(key)
      if (typeof val === 'string' && val.length > 0)
        return val
    }
    if (typeof localStorage !== 'undefined')
      return localStorage.getItem(key)
  }
  catch {}
  return null
}

export function writeCraftStorage(key: string, value: string): void {
  try {
    const craft = craftHandle()
    if (typeof craft?.storage?.setSync === 'function') {
      craft.storage.setSync(key, value)
      return
    }
    if (typeof craft?.storage?.set === 'function') {
      craft.storage.set(key, value)
      return
    }
    if (typeof localStorage !== 'undefined')
      localStorage.setItem(key, value)
  }
  catch {}
}

export function isLocalDesktopAgentAvailable(): boolean {
  const appUrl = String(nativeBridge()?.appURL ?? '')
  return /^https?:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?\b/i.test(appUrl)
}

export function getAppVersionLabel(): string {
  const bridge = nativeBridge()
  const ver = String(bridge?.appVersion ?? '').trim()
  const build = String(bridge?.appBuild ?? '').trim()
  if (ver && build)
    return `${ver} (${build})`
  return ver || '1.0.0'
}

export function getInitialWindowParam(key: string): string {
  try {
    const params = (globalThis as Record<string, any>).__stxNativeParams
    if (params && typeof params === 'object' && params[key] != null)
      return String(params[key])
  }
  catch {}
  return ''
}

export function getRefreshIntervalSec(): number {
  const raw = readCraftStorage(REFRESH_KEY)
  if (raw == null)
    return 60
  const parsed = Number(raw)
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : 60
}

export function setRefreshIntervalSec(sec: number): void {
  writeCraftStorage(REFRESH_KEY, String(Math.max(0, Math.round(sec))))
}

export function notifyOtherWindows(payload: Record<string, unknown>): void {
  try {
    const post = craftHandle()?.desktop?.post
    if (typeof post === 'function')
      void post(payload)
  }
  catch {}
}

export function openNativeSettingsWindow(appName: string, pane?: string): boolean {
  try {
    const desktop = craftHandle()?.desktop
    if (typeof desktop?.openWindow === 'function') {
      void desktop.openWindow({
        name: 'settings',
        route: 'Settings',
        title: `${appName} Settings`,
        titlebarStyle: 'transparent',
        width: 780,
        height: 540,
        minWidth: 660,
        minHeight: 460,
        ...(pane ? { params: { pane } } : {}),
      })
      if (pane)
        notifyOtherWindows({ type: 'of:settings-pane', pane })
      return true
    }
  }
  catch {}
  return false
}

export function onDesktopCommand(handler: (id: string) => void): () => void {
  try {
    const register = craftHandle()?.desktop?.onCommand
    if (typeof register === 'function') {
      const stop = register(handler)
      if (typeof stop === 'function')
        return stop
    }
  }
  catch {}
  return () => {}
}

export function onDesktopMessage(handler: (message: Record<string, any>, from: string) => void): () => void {
  try {
    const register = craftHandle()?.desktop?.onMessage
    if (typeof register === 'function') {
      const stop = register((msg: unknown, from: string) => {
        if (msg && typeof msg === 'object')
          handler(msg as Record<string, any>, from || '')
      })
      if (typeof stop === 'function')
        return stop
    }
  }
  catch {}
  return () => {}
}

export async function getLaunchAtLogin(): Promise<boolean> {
  try {
    const desktop = craftHandle()?.desktop
    if (typeof desktop?.getLaunchAtLogin === 'function') {
      const res = await desktop.getLaunchAtLogin()
      return Boolean(res === true || res?.enabled === true)
    }
  }
  catch {}
  return false
}

export async function setLaunchAtLogin(enabled: boolean): Promise<boolean> {
  try {
    const desktop = craftHandle()?.desktop
    if (typeof desktop?.setLaunchAtLogin === 'function') {
      const res = await desktop.setLaunchAtLogin(enabled)
      return Boolean(res === true || res?.enabled === true)
    }
  }
  catch {}
  return false
}

function emptySnapshot(): LocalDiscoverySnapshot {
  return {
    profiles: [],
    activeProfileId: '',
    scanRoots: ['~/Code', '~/Code/Apps'],
    autoScan: true,
    refreshIntervalSec: getRefreshIntervalSec(),
    stacksRegistryPath: '~/.config/stacks/hq-desktop.json',
    stacksRegistryExists: false,
    scannedAt: '',
    agentAvailable: false,
  }
}

function desktopAgentHeaders(withJson = false): Record<string, string> {
  const headers: Record<string, string> = { Accept: 'application/json' }
  if (withJson)
    headers['Content-Type'] = 'application/json'
  const g = globalThis as Record<string, any>
  const token = String(g.__OPENFARM_DESKTOP_AGENT_TOKEN__ ?? g.craft?.desktopAgentToken ?? '').trim()
  if (token)
    headers.Authorization = `Bearer ${token}`
  return headers
}

export async function fetchLocalDiscoverySnapshot(forceRescan = false): Promise<LocalDiscoverySnapshot> {
  if (!isLocalDesktopAgentAvailable())
    return emptySnapshot()
  try {
    const endpoint = forceRescan ? '/__desktop/local-projects/rescan' : '/__desktop/local-projects'
    const res = await fetch(endpoint, {
      method: forceRescan ? 'POST' : 'GET',
      headers: desktopAgentHeaders(false),
    })
    if (!res.ok)
      return emptySnapshot()
    const body = await res.json().catch(() => null) as Partial<LocalDiscoverySnapshot> | null
    if (!body || !Array.isArray(body.profiles))
      return emptySnapshot()
    if (typeof body.refreshIntervalSec === 'number')
      setRefreshIntervalSec(body.refreshIntervalSec)
    return {
      profiles: body.profiles,
      activeProfileId: String(body.activeProfileId ?? ''),
      scanRoots: Array.isArray(body.scanRoots) ? body.scanRoots : ['~/Code', '~/Code/Apps'],
      autoScan: body.autoScan !== false,
      refreshIntervalSec: typeof body.refreshIntervalSec === 'number' ? body.refreshIntervalSec : getRefreshIntervalSec(),
      stacksRegistryPath: String(body.stacksRegistryPath ?? '~/.config/stacks/hq-desktop.json'),
      stacksRegistryExists: Boolean(body.stacksRegistryExists),
      scannedAt: String(body.scannedAt ?? ''),
      agentAvailable: true,
    }
  }
  catch {
    return emptySnapshot()
  }
}

export async function postSelectLocalProject(id: string): Promise<void> {
  if (!isLocalDesktopAgentAvailable())
    return
  try {
    await fetch('/__desktop/local-projects/select', {
      method: 'POST',
      headers: desktopAgentHeaders(true),
      body: JSON.stringify({ id }),
    })
  }
  catch {}
}

/** Save a holding with the desktop agent. The token stays in this app's own storage. */
export async function postSaveLocalProject(input: {
  url: string
  farm?: string
  name?: string
  localPath?: string
}): Promise<void> {
  if (!isLocalDesktopAgentAvailable())
    return
  try {
    await fetch('/__desktop/local-projects/save', {
      method: 'POST',
      headers: desktopAgentHeaders(true),
      body: JSON.stringify(input),
    })
  }
  catch {}
}

/** Clear the tokens an earlier version saved in the desktop agent's file. */
export async function forgetLocalProjectTokens(): Promise<void> {
  if (!isLocalDesktopAgentAvailable())
    return
  try {
    await fetch('/__desktop/local-projects/forget-tokens', {
      method: 'POST',
      headers: desktopAgentHeaders(true),
    })
  }
  catch {}
}

export async function deleteLocalProject(id: string): Promise<void> {
  if (!isLocalDesktopAgentAvailable())
    return
  try {
    await fetch(`/__desktop/local-projects?id=${encodeURIComponent(id)}`, {
      method: 'DELETE',
      headers: desktopAgentHeaders(false),
    })
  }
  catch {}
}

export async function saveDesktopDiscoverySettings(input: {
  autoScan?: boolean
  scanRoots?: string[]
  refreshIntervalSec?: number
  resetRoots?: boolean
}): Promise<LocalDiscoverySnapshot> {
  if (typeof input.refreshIntervalSec === 'number')
    setRefreshIntervalSec(input.refreshIntervalSec)
  if (!isLocalDesktopAgentAvailable())
    return emptySnapshot()
  try {
    const res = await fetch('/__desktop/settings', {
      method: 'POST',
      headers: desktopAgentHeaders(true),
      body: JSON.stringify(input),
    })
    const body = await res.json().catch(() => null) as { snapshot?: Partial<LocalDiscoverySnapshot> } | null
    const snap = body?.snapshot
    if (!res.ok || !snap || !Array.isArray(snap.profiles))
      return fetchLocalDiscoverySnapshot(false)
    return {
      profiles: snap.profiles,
      activeProfileId: String(snap.activeProfileId ?? ''),
      scanRoots: Array.isArray(snap.scanRoots) ? snap.scanRoots : ['~/Code', '~/Code/Apps'],
      autoScan: snap.autoScan !== false,
      refreshIntervalSec: typeof snap.refreshIntervalSec === 'number' ? snap.refreshIntervalSec : getRefreshIntervalSec(),
      stacksRegistryPath: String(snap.stacksRegistryPath ?? '~/.config/stacks/hq-desktop.json'),
      stacksRegistryExists: Boolean(snap.stacksRegistryExists),
      scannedAt: String(snap.scannedAt ?? ''),
      agentAvailable: true,
    }
  }
  catch {
    return emptySnapshot()
  }
}

export interface NativeMenuItem {
  id?: string
  label?: string
  shortcut?: string
  icon?: string
  separator?: boolean
  disabled?: boolean
  checked?: boolean
}

export interface NativeMenuDefinition {
  title: string
  items: NativeMenuItem[]
}

export function setNativeAppMenus(menus: NativeMenuDefinition[]): void {
  try {
    const fn = craftHandle()?.desktop?.setMenus
    if (typeof fn === 'function')
      void fn(menus)
  }
  catch {}
}

export async function copyToClipboard(text: string): Promise<boolean> {
  const value = String(text ?? '')
  if (!value)
    return false
  try {
    const clip = craftHandle()?.clipboard
    if (typeof clip?.write === 'function') {
      await clip.write(value)
      return true
    }
    if (typeof clip?.setString === 'function') {
      await clip.setString(value)
      return true
    }
    if (typeof clip?.writeText === 'function') {
      await clip.writeText(value)
      return true
    }
    if (typeof navigator !== 'undefined' && typeof navigator.clipboard?.writeText === 'function') {
      await navigator.clipboard.writeText(value)
      return true
    }
  }
  catch {}
  return false
}

export function sourceLabel(source?: string): string {
  if (source === 'env')
    return '.env'
  if (source === 'stacks')
    return 'Stacks'
  if (source === 'default')
    return 'Cloud'
  return 'Saved'
}

export interface DesktopUpdateStatus {
  currentVersion: string
  state: 'unavailable' | 'idle' | 'checking' | 'current' | 'available' | 'downloading' | 'installing' | 'installed' | 'error'
  selfUpdating: boolean
  reason?: string
  version?: string
  notes?: string
  publishedAt?: string
  progress?: number
  error?: string
  lastCheckedAt?: string
}

function normalizeUpdateStatus(raw: DesktopUpdateStatus): DesktopUpdateStatus {
  if (raw.state === 'error' && typeof raw.error === 'string' && /\bHTTP 404\b/i.test(raw.error)) {
    return {
      ...raw,
      state: 'unavailable',
      reason: 'Update feed not published at this endpoint (HTTP 404).',
      lastCheckedAt: raw.lastCheckedAt || new Date().toISOString(),
    }
  }
  return raw
}

export async function getDesktopUpdateStatus(): Promise<DesktopUpdateStatus> {
  const currentVersion = String(nativeBridge()?.appVersion ?? '1.0.0').trim() || '1.0.0'
  const fallback: DesktopUpdateStatus = {
    currentVersion,
    state: 'unavailable',
    selfUpdating: false,
    reason: 'Updates are delivered via Pantry or TestFlight.',
  }
  try {
    const updater = craftHandle()?.updater
    if (typeof updater?.status === 'function') {
      const status = await updater.status()
      if (status && typeof status === 'object' && typeof status.state === 'string')
        return normalizeUpdateStatus(status as DesktopUpdateStatus)
    }
  }
  catch {}
  return fallback
}

export function onDesktopUpdateChange(handler: (status: DesktopUpdateStatus) => void): () => void {
  try {
    const onChange = craftHandle()?.updater?.onChange
    if (typeof onChange === 'function') {
      const stop = onChange((status: unknown) => {
        if (status && typeof status === 'object' && typeof (status as DesktopUpdateStatus).state === 'string')
          handler(normalizeUpdateStatus(status as DesktopUpdateStatus))
      })
      if (typeof stop === 'function')
        return stop
    }
  }
  catch {}
  return () => {}
}

export async function checkDesktopUpdate(): Promise<DesktopUpdateStatus> {
  try {
    const updater = craftHandle()?.updater
    if (typeof updater?.check === 'function') {
      const status = await updater.check()
      if (status && typeof status === 'object' && typeof status.state === 'string')
        return normalizeUpdateStatus(status as DesktopUpdateStatus)
    }
  }
  catch {}
  return getDesktopUpdateStatus()
}

export async function installDesktopUpdate(): Promise<DesktopUpdateStatus> {
  try {
    const updater = craftHandle()?.updater
    if (typeof updater?.install === 'function') {
      const status = await updater.install()
      if (status && typeof status === 'object' && typeof status.state === 'string')
        return normalizeUpdateStatus(status as DesktopUpdateStatus)
    }
  }
  catch {}
  return getDesktopUpdateStatus()
}

export async function relaunchDesktopForUpdate(): Promise<void> {
  try {
    const updater = craftHandle()?.updater
    if (typeof updater?.relaunch === 'function')
      await updater.relaunch()
  }
  catch {}
}
