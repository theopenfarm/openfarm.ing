/** What a holding shows, and the changes a farmer makes to it: findings, flights, capabilities and herd drives. */

import { FarmProfile, farmQuerySuffix, isRowId, parseFarmUrl, profileFarmBody, rememberHoldings } from './profiles'
import { farmFetch, HttpRejectionError, sendThroughConflict, signInEndedText } from './session'
import { fill, formatNativeClock, i18n } from '../native-i18n'

export interface FarmInfo {
  id: number
  name: string
  region: string
  hectares: number
  segment: string
  /** What this account may do on the farm (`owner`, `co_manager`, ...). */
  role?: string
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
  /** From 0 to 1; missing or null when the finding came without one. */
  confidence?: number | null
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
  herdId?: number
  herdName: string
  fromField: string
  toField: string
  toFieldId?: number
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
  /** Open security alarms, or null when this account may not see them. */
  openAlarms?: number | null
}

function formatClock(iso?: string): string {
  const date = iso ? new Date(iso) : new Date()
  if (Number.isNaN(date.getTime()))
    return ''
  return formatNativeClock(date)
}

export function normalizeHerdingMove(raw: Record<string, any>): HerdingMoveItem {
  const id = Number(raw.id ?? 0)
  return {
    id,
    ...(isRowId(raw.herdId) ? { herdId: raw.herdId } : {}),
    ...(isRowId(raw.toFieldId) ? { toFieldId: raw.toFieldId } : {}),
    herdName: String(raw.herdName ?? raw.herd ?? fill(i18n.native.client.moveFallback, { id: String(id) })),
    fromField: String(raw.fromField ?? raw.from ?? i18n.native.client.origin),
    toField: String(raw.toField ?? raw.to ?? i18n.native.client.destination),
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
  const baseUrl = parseFarmUrl(profile.url)
  const load = (query: string) => farmFetch(profile, `/api/native/dashboard${query}`, { signal }).catch(() => null)
  const query = farmQuerySuffix(profile)
  let nativeRes = await load(query)
  // The holding on screen may have been taken away from this account: ask for the ones it still has.
  if (nativeRes?.status === 403 && query)
    nativeRes = await load('')
  if (nativeRes && nativeRes.ok) {
    const data = await nativeRes.json() as Partial<FarmDashboardData> & { security?: { metrics?: { openIncidents?: number } } | null }
    if (profile.token && data.mode !== 'live')
      throw new HttpRejectionError(401, signInEndedText(profile))
    if (profile.token && Array.isArray(data.farms))
      rememberHoldings(profile, data.farms)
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
      openAlarms: data.security?.metrics?.openIncidents ?? null,
    }
  }
  if (profile.token) {
    if (!nativeRes)
      throw new Error(fill(i18n.native.client.unreachableLive, { url: baseUrl }))
    if (nativeRes.status === 401)
      throw new HttpRejectionError(401, signInEndedText(profile))
    if (nativeRes.status === 403)
      throw new HttpRejectionError(403, i18n.native.client.accountMayNotOpen)
    if (nativeRes.status === 429)
      throw new Error(i18n.native.client.rateLimited)
    throw new Error(fill(i18n.native.client.serverUnavailable, { status: String(nativeRes.status) }))
  }

  // Graceful fallback to public endpoints (/api/field-report + /api/features)
  const [reportRes, featuresRes] = await Promise.all([
    farmFetch(profile, '/api/field-report', { signal }).catch(() => null),
    farmFetch(profile, '/api/features', { signal }).catch(() => null),
  ])

  const reportPayload = reportRes && reportRes.ok ? await reportRes.json().catch(() => null) as any : null
  const featuresPayload = featuresRes && featuresRes.ok ? await featuresRes.json().catch(() => null) as any : null
  const report = reportPayload?.data ?? null
  const featureList: any[] = Array.isArray(featuresPayload?.data) ? featuresPayload.data : []

  if (!report && featureList.length === 0)
    throw new Error(fill(i18n.native.client.unreachable, { url: baseUrl }))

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
        label: String(item.label ?? i18n.native.client.detectionFallback),
        severity: String(item.severity ?? 'medium'),
        status: 'open',
        field: fieldName,
        foundOn: flownAt,
        confidence: Number(item.confidence) > 0 ? Number(item.confidence) : null,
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
      error: err instanceof Error ? err.message : i18n.native.client.connectionFailed,
    }
  }
}

export async function updateDetectionStatus(
  profile: FarmProfile,
  detectionId: number,
  intent: 'treated' | 'dismiss' | 'reopen',
): Promise<{ ok: boolean, status: string }> {
  const res = await farmFetch(profile, `/api/native/detections/${encodeURIComponent(String(detectionId))}`, {
    method: 'POST',
    body: { intent, ...profileFarmBody(profile) },
  })
  const body = await res.json().catch(() => ({})) as { ok?: boolean, status?: string, message?: string }
  if (!res.ok || !body.ok)
    throw new HttpRejectionError(res.status, body.message || i18n.native.client.updateDetectionFailed)
  return { ok: true, status: body.status || intent }
}

export async function scheduleFarmFlight(
  profile: FarmProfile,
  fieldId: number,
  purpose: string,
): Promise<{ ok: boolean, status: string }> {
  const res = await farmFetch(profile, '/api/native/flights', {
    method: 'POST',
    body: { field_id: fieldId, purpose, ...profileFarmBody(profile) },
  })
  const body = await res.json().catch(() => ({})) as { ok?: boolean, status?: string, message?: string }
  if (!res.ok || !body.ok)
    throw new HttpRejectionError(res.status, body.message || i18n.native.client.scheduleFlightFailed)
  return { ok: true, status: body.status || 'scheduled' }
}

export async function cancelFarmFlight(
  profile: FarmProfile,
  flightId: number,
): Promise<{ ok: boolean }> {
  const res = await farmFetch(profile, `/api/native/flights/${encodeURIComponent(String(flightId))}/cancel`, {
    method: 'POST',
    body: profileFarmBody(profile),
  })
  const body = await res.json().catch(() => ({})) as { ok?: boolean, message?: string }
  if (!res.ok || !body.ok)
    throw new HttpRejectionError(res.status, body.message || i18n.native.client.cancelFlightFailed)
  return { ok: true }
}

export async function updateFarmCapability(
  profile: FarmProfile,
  slug: string,
  intent: 'enable' | 'pause' | 'disable',
  cadenceDays = 14,
): Promise<{ ok: boolean, status: string }> {
  const res = await farmFetch(profile, '/api/native/capabilities', {
    method: 'POST',
    body: { slug, intent, cadence_days: cadenceDays, ...profileFarmBody(profile) },
  })
  const body = await res.json().catch(() => ({})) as { ok?: boolean, status?: string, message?: string }
  if (!res.ok || !body.ok)
    throw new HttpRejectionError(res.status, body.message || i18n.native.client.changeCapabilityFailed)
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

/**
 * One step of a herd drive. `aircraftSerial` names the aircraft that starts
 * it: the server refuses a grounded one, and an unnamed one while any is
 * grounded. The answer carries the welfare notices the server raised.
 */
export async function runHerdingAction(
  profile: FarmProfile,
  moveId: number,
  action: 'authorise' | 'start' | 'complete' | 'abort',
  details: { telemetry?: HerdingCompleteTelemetry, aircraftSerial?: string } = {},
): Promise<{ ok: boolean, warnings: string[] }> {
  const { telemetry, aircraftSerial } = details
  if (action === 'complete') {
    if (!telemetry || !Number.isFinite(telemetry.head_after) || telemetry.head_after < 0 || !Number.isFinite(telemetry.drive_minutes) || telemetry.drive_minutes <= 0)
      throw new HttpRejectionError(422, i18n.native.client.herdingTelemetryRequired)
  }
  const send = () => farmFetch(profile, `/api/herding/${encodeURIComponent(String(moveId))}/${action}`, {
    method: 'POST',
    body: { ...telemetry, ...(aircraftSerial ? { aircraft_serial: aircraftSerial } : {}), ...profileFarmBody(profile) },
  })
  const res = action === 'abort' ? await sendThroughConflict(send) : await send()
  const body = await res.json().catch(() => ({})) as { message?: string, detail?: string, warnings?: unknown }
  if (!res.ok)
    throw new HttpRejectionError(res.status, body.detail || body.message || fill(i18n.native.client.herdingActionFailed[action], { status: String(res.status) }))
  return { ok: true, warnings: Array.isArray(body.warnings) ? body.warnings.map(String) : [] }
}

/** What the server would say about flying this drive now: reasons it would refuse, and notes on the animals' welfare. */
export async function checkHerdingMove(profile: FarmProfile, move: HerdingMoveItem): Promise<{ blockReasons: string[], warnings: string[] }> {
  const res = await farmFetch(profile, '/api/herding/preflight', {
    method: 'POST',
    body: { herd_id: move.herdId, destination_field_id: move.toFieldId, ...profileFarmBody(profile) },
  })
  const body = await res.json().catch(() => null) as { data?: { preflight?: { blockReasons?: unknown[], warnings?: unknown[] } }, message?: string } | null
  const preflight = body?.data?.preflight
  if (!res.ok || !preflight)
    throw new HttpRejectionError(res.status, body?.message || i18n.native.client.conditionsNotChecked)
  return { blockReasons: (preflight.blockReasons ?? []).map(String), warnings: (preflight.warnings ?? []).map(String) }
}
