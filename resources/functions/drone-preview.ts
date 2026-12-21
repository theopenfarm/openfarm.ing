interface PreviewEnvelope {
  data?: {
    context?: { farmId?: number, fieldId?: number, declarationId?: string }
    geometry?: { sourceReference?: string }
    source?: { sha256?: string }
    dispatchPerformed?: boolean
    observationPerformed?: boolean
    physicalFlightEnabled?: boolean
    plan?: {
      assumptions?: string[]
      survey?: { areaM2: number, distanceM: number, estimatedPhotos: number, estimatedSeconds: number, gsdM: number, requiredWh: number, lanes: { id: string, headingDeg: number, lengthM: number }[] }
    }
  }
  error?: string
}

interface PlanningField {
  farmId: number
  fieldId: number
  farmName: string
  fieldName: string
}

/** Why a planning request failed. The page shows each in its own language; the codes the service sends are listed too. */
export type DronePreviewFailure
  = | 'fields-failed'
    | 'fields-invalid'
    | 'choose-field'
    | 'file-too-large'
    | 'session-reload'
    | 'file-not-utf8'
    | 'declaration-mismatch'
    | 'preview-failed'
    | 'preview-invalid'
    | 'farmer-session-required'
    | 'field-unavailable'
    | 'invalid-declaration'
    | 'planner-refused-declaration'
    | 'planner-unavailable'
    | 'preview-busy'
    | 'preview-cancelled'

const SERVICE_FAILURES = new Set<DronePreviewFailure>(['farmer-session-required', 'field-unavailable', 'invalid-declaration', 'planner-refused-declaration', 'planner-unavailable', 'preview-busy', 'preview-cancelled'])

export class DronePreviewError extends Error {
  readonly code: DronePreviewFailure
  readonly status?: number

  constructor(code: DronePreviewFailure, status?: number) {
    super(code)
    this.name = 'DronePreviewError'
    this.code = code
    this.status = status
  }
}

function combinedSignal(signal: AbortSignal, timeoutMs = 20_000): AbortSignal {
  return typeof AbortSignal.any === 'function' && typeof AbortSignal.timeout === 'function'
    ? AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)])
    : signal
}

function requestedFarmIdFromLocation(): number | null {
  try {
    if (typeof location === 'undefined')
      return null
    const raw = new URLSearchParams(location.search).get('farm') ?? new URLSearchParams(location.search).get('farm_id')
    if (!raw || !/^\d+$/.test(raw.trim()))
      return null
    const parsed = Number(raw.trim())
    return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null
  }
  catch {
    return null
  }
}

export async function requestDronePlanningFields(signal: AbortSignal): Promise<PlanningField[] | null> {
  const response = await fetch('/api/agriculture/planning-fields', {
    credentials: 'same-origin', cache: 'no-store', headers: { Accept: 'application/json' }, signal: combinedSignal(signal),
  })
  if (response.status === 401)
    return null
  if (!response.ok)
    throw new DronePreviewError('fields-failed', response.status)
  const result = await response.json()
  if (!Array.isArray(result?.data) || result.data.some((field: PlanningField) =>
    !field || !Number.isSafeInteger(field.farmId) || !Number.isSafeInteger(field.fieldId) || typeof field.farmName !== 'string' || typeof field.fieldName !== 'string',
  ))
    throw new DronePreviewError('fields-invalid')
  const requestedFarmId = requestedFarmIdFromLocation()
  const rows = result.data as PlanningField[]
  if (requestedFarmId !== null) {
    const scoped = rows.filter(field => field.farmId === requestedFarmId)
    if (scoped.length > 0)
      return scoped
  }
  return rows
}

export function planningFormData(event: SubmitEvent): FormData | null {
  return event.currentTarget instanceof HTMLFormElement ? new FormData(event.currentTarget) : null
}

function csrfCookieToken(): string | undefined {
  // Match Csrf.ts: last duplicate X-CSRF-Token cookie wins.
  const csrfPairs = document.cookie.split(';').map(pair => pair.trim()).filter(pair => pair.startsWith('X-CSRF-Token='))
  const token = csrfPairs.length > 0 ? csrfPairs[csrfPairs.length - 1]!.slice('X-CSRF-Token='.length) : undefined
  return token && /^[0-9a-f]{64}$/i.test(token) ? token : undefined
}

/**
 * The CSRF token, fetching a fresh cookie from GET /api/csrf when the page's
 * one has expired (it lives two hours; a dashboard tab can stay open longer).
 */
async function csrfToken(signal: AbortSignal): Promise<string | undefined> {
  const current = csrfCookieToken()
  if (current)
    return current
  await fetch('/api/csrf', { credentials: 'same-origin', cache: 'no-store', headers: { Accept: 'application/json' }, signal }).catch(() => null)
  return csrfCookieToken()
}

export async function requestDronePreview(form: FormData, signal: AbortSignal) {
  const scope = form.get('field_scope'), file = form.get('declaration')
  if (typeof scope !== 'string' || !/^\d+:\d+$/.test(scope))
    throw new DronePreviewError('choose-field')
  if (!(file instanceof File) || file.size < 1 || file.size > 262_144)
    throw new DronePreviewError('file-too-large')
  const token = await csrfToken(signal)
  signal.throwIfAborted()
  if (!token)
    throw new DronePreviewError('session-reload')

  const [farmId, fieldId] = scope.split(':').map(Number)
  const bytes = await file.arrayBuffer()
  signal.throwIfAborted()
  let context: PreviewEnvelope['data']
  try {
    context = JSON.parse(new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes))
  }
  catch {
    throw new DronePreviewError('file-not-utf8')
  }
  if (context?.context?.farmId !== farmId || context?.context?.fieldId !== fieldId)
    throw new DronePreviewError('declaration-mismatch')

  const response = await fetch('/api/agriculture/planning-preview', {
    method: 'POST',
    credentials: 'same-origin',
    cache: 'no-store',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', 'X-CSRF-Token': token },
    body: bytes,
    signal: combinedSignal(signal),
  })
  const result = await response.json().catch(() => ({})) as PreviewEnvelope
  if (!response.ok) {
    const reported = result?.error as DronePreviewFailure | undefined
    const code = reported && SERVICE_FAILURES.has(reported) ? reported : response.status === 403 ? 'session-reload' : 'preview-failed'
    throw new DronePreviewError(code, response.status)
  }
  const data = result?.data, plan = data?.plan, survey = plan?.survey, selected = data?.context
  if (!data || !plan || !survey || !selected || selected.farmId !== farmId || selected.fieldId !== fieldId
    || data.dispatchPerformed !== false || data.observationPerformed !== false || data.physicalFlightEnabled !== false
    || typeof selected.declarationId !== 'string' || typeof data.geometry?.sourceReference !== 'string'
    || typeof data.source?.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(data.source.sha256)
    || ![survey.areaM2, survey.distanceM, survey.estimatedPhotos, survey.estimatedSeconds, survey.gsdM, survey.requiredWh].every(Number.isFinite)
    || !Array.isArray(survey.lanes) || !survey.lanes.length || survey.lanes.some(lane => typeof lane?.id !== 'string' || !Number.isFinite(lane.headingDeg) || !Number.isFinite(lane.lengthM))
    || !Array.isArray(plan.assumptions) || plan.assumptions.some(item => typeof item !== 'string'))
    throw new DronePreviewError('preview-invalid')
  return { declarationId: selected.declarationId, sourceReference: data.geometry.sourceReference, sha256: data.source.sha256, survey, assumptions: plan.assumptions }
}
