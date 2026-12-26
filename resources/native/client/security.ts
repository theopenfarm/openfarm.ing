/** Perimeter mode, emergency halt, lone-worker shifts, fleet state and emergency passes. */

import { fetchFarmDashboard } from './holding'
import { offlineQueueScope } from './offline'
import { activeProfile, chosenHoldingId, FarmProfile, farmQuerySuffix, needsHoldingChoice, profileFarmBody, shownHoldingId } from './profiles'
import { farmFetch, HttpRejectionError } from './session'
import { readCraftStorage, writeCraftStorage } from '../desktop-sync'
import { fill, i18n } from '../native-i18n'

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
  const holding = shownHoldingId(profile ?? activeProfile())
  return `${ISLAND_CACHE_KEY_PREFIX}:${offlineQueueScope(profile)}${holding === null ? '' : `:farm=${holding}`}`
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
  const res = await farmFetch(profile, `/api/security${farmQuerySuffix(profile)}`, { signal })
  if (!res.ok)
    throw new HttpRejectionError(res.status, fill(i18n.native.client.securityRefreshFailed, { status: String(res.status) }))
  const json = await res.json().catch(() => null) as { data?: FarmSecurityOverview } | null
  return json?.data ?? null
}

export async function setFarmSecurityMode(profile: FarmProfile, mode: string): Promise<void> {
  const res = await farmFetch(profile, '/api/security/mode', {
    method: 'POST',
    body: { mode, ...profileFarmBody(profile) },
  })
  if (!res.ok) {
    const reply = await res.json().catch(() => ({})) as { message?: string, detail?: string }
    throw new HttpRejectionError(res.status, reply.detail || reply.message || i18n.native.client.changeRefused)
  }
}

export interface EmergencyHaltResult {
  ok: boolean
  status: number
  message: string
}

/**
 * Halt the holding this profile has open. The server halts every holding the
 * account can reach when none is named, so an account with several has to
 * have picked one. Throws when the server could not be reached.
 */
export async function triggerFleetEmergencyHaltDetailed(profile: FarmProfile, reason: string): Promise<EmergencyHaltResult> {
  let target = profile
  // This device has not loaded the account yet, so it does not know how many holdings a halt would stop.
  if (profile.token && !profile.farms && chosenHoldingId(profile) === null)
    target = { ...profile, farms: (await fetchFarmDashboard(profile)).farms }
  if (needsHoldingChoice(target))
    return { ok: false, status: 0, message: i18n.native.client.haltPickHolding }
  const res = await farmFetch(target, '/api/emergency/halt', {
    method: 'POST',
    body: { reason, ...profileFarmBody(target) },
  })
  const body = await res.json().catch(() => ({})) as { message?: string, detail?: string, error?: string }
  if (!res.ok) {
    return {
      ok: false,
      status: res.status,
      message: body.detail || body.message || body.error || fill(i18n.native.client.haltRejected, { status: String(res.status) }),
    }
  }
  return {
    ok: true,
    status: res.status,
    message: body.message || i18n.native.client.haltIssued,
  }
}

/** The solo tasks a lone-worker shift can be started for, as the server knows them. */
export const NATIVE_SOLO_TASKS = [
  { value: 'remote_pasture_fencing', label: i18n.native.client.soloTasks.remote_pasture_fencing },
  { value: 'forestry_chainsaw', label: i18n.native.client.soloTasks.forestry_chainsaw },
  { value: 'night_harvest', label: i18n.native.client.soloTasks.night_harvest },
  { value: 'slurry_pit_work', label: i18n.native.client.soloTasks.slurry_pit_work },
  { value: 'silo_maintenance', label: i18n.native.client.soloTasks.silo_maintenance },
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
    return i18n.native.client.setupChooseTask
  if (!setup.locationLabel.trim())
    return i18n.native.client.setupSayWhere
  if (!setup.ropsAndPtoChecked)
    return i18n.native.client.setupCheckGuards
  if ((setup.taskType === 'slurry_pit_work' || setup.taskType === 'silo_maintenance') && !setup.gasMonitorActive)
    return i18n.native.client.setupGasMonitor
  return null
}

export async function submitNativeLoneWorkerOp(
  profile: FarmProfile,
  payload: Record<string, unknown>,
): Promise<{ ok: boolean, status?: number, data?: any, error?: string }> {
  const res = await farmFetch(profile, '/api/security/lone-worker', {
    method: 'POST',
    body: { ...profileFarmBody(profile), ...payload },
  })
  const body = await res.json().catch(() => ({})) as { ok?: boolean, data?: any, detail?: string, message?: string }
  if (!res.ok)
    return { ok: false, status: res.status, error: body.detail || body.message || fill(i18n.native.client.loneWorkerFailed, { status: String(res.status) }) }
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
  const res = await farmFetch(profile, `/api/fleet/summary${farmQuerySuffix(profile)}`, { signal })
  if (!res.ok)
    throw new HttpRejectionError(res.status, fill(i18n.native.client.fleetRefreshFailed, { status: String(res.status) }))
  const json = await res.json().catch(() => null) as { data?: Record<string, any> } | null
  const raw = json?.data
  if (!raw)
    return null
  const rawAssets: Array<Record<string, any>> = Array.isArray(raw.assets) ? raw.assets : []
  const assets = rawAssets.map((a) => {
    const aw = a.airworthiness ?? {}
    return {
      serial: String(a.serial ?? ''),
      name: String(a.name ?? a.serial ?? i18n.native.client.assetFallback),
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
    farm: String(raw.farm ?? profile.name ?? i18n.native.client.holdingFallback),
    airworthyCount,
    groundedCount,
    assets,
  }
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
  const res = await farmFetch(profile, '/api/security/emergency-pass', {
    method: 'POST',
    body: {
      ...profileFarmBody(profile),
      responder_kind: options.responderKind ?? 'fire_brigade',
      gate_label: options.gateLabel,
      ...(options.gateLat !== undefined ? { gate_lat: options.gateLat } : {}),
      ...(options.gateLon !== undefined ? { gate_lon: options.gateLon } : {}),
      ...(options.waterSourceNote ? { water_source_note: options.waterSourceNote } : {}),
    },
  })
  const json = await res.json().catch(() => null) as { message?: string, data?: { id?: string, url?: string, expiresAt?: string } } | null
  if (!res.ok || !json?.data?.url || !json.data.id)
    throw new HttpRejectionError(res.status, json?.message || i18n.native.client.passNotIssued)
  return { id: json.data.id, url: json.data.url, expiresAt: json.data.expiresAt }
}

/** End a responder pass now. Its link stops working for everyone who has it. */
export async function revokeEmergencyPass(profile: FarmProfile, passId: string): Promise<void> {
  const res = await farmFetch(profile, `/api/security/emergency-pass/${encodeURIComponent(passId)}/revoke`, {
    method: 'POST',
    body: profileFarmBody(profile),
  })
  // A pass the server no longer has cannot be opened either.
  if (!res.ok && res.status !== 404)
    throw new HttpRejectionError(res.status, 'the pass was not ended.')
}
