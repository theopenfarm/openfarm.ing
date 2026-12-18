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

export class DronePreviewError extends Error {
  readonly status?: number

  constructor(message: string, status?: number) {
    super(message)
    this.name = 'DronePreviewError'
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
    throw new DronePreviewError('Fields could not be loaded. Try again.', response.status)
  const result = await response.json()
  if (!Array.isArray(result?.data) || result.data.some((field: PlanningField) =>
    !field || !Number.isSafeInteger(field.farmId) || !Number.isSafeInteger(field.fieldId) || typeof field.farmName !== 'string' || typeof field.fieldName !== 'string',
  ))
    throw new DronePreviewError('The planning service returned an invalid field list.')
  const requestedFarmId = requestedFarmIdFromLocation()
  const rows = result.data as PlanningField[]
  if (requestedFarmId !== null) {
    const scoped = rows.filter(field => field.farmId === requestedFarmId)
    if (scoped.length > 0)
      return scoped
  }
  return rows
}

const failureMessages: Record<string, string> = {
  'farmer-session-required': 'Your session expired. Sign in and try again.',
  'field-unavailable': 'This field is no longer available for planning. Reload to update your field list.',
  'invalid-declaration': 'Choose a valid version 1 field declaration within 256 KB.',
  'planner-refused-declaration': 'The planner refused this declaration. Ask the person who prepared it to review the geometry and equipment settings.',
  'planner-unavailable': 'The planning service is unavailable. Try again later.',
  'preview-busy': 'A preview is already running. Wait a moment and try again.',
  'preview-cancelled': 'The preview timed out. Try again.',
}

export function planningFormData(event: SubmitEvent): FormData | null {
  return event.currentTarget instanceof HTMLFormElement ? new FormData(event.currentTarget) : null
}

export async function requestDronePreview(form: FormData, signal: AbortSignal) {
  const scope = form.get('field_scope'), file = form.get('declaration')
  // Match Csrf.ts: last duplicate X-CSRF-Token cookie wins.
  const csrfPairs = document.cookie.split(';').map(pair => pair.trim()).filter(pair => pair.startsWith('X-CSRF-Token='))
  const token = csrfPairs.length > 0 ? csrfPairs[csrfPairs.length - 1]!.slice('X-CSRF-Token='.length) : undefined
  if (typeof scope !== 'string' || !/^\d+:\d+$/.test(scope))
    throw new DronePreviewError('Choose a field to preview.')
  if (!(file instanceof File) || file.size < 1 || file.size > 262_144)
    throw new DronePreviewError('Choose a field declaration file within 256 KB.')
  if (!token || !/^[0-9a-f]{64}$/i.test(token))
    throw new DronePreviewError('Reload this page to start a new planning session.')

  const [farmId, fieldId] = scope.split(':').map(Number)
  const bytes = await file.arrayBuffer()
  signal.throwIfAborted()
  let context: PreviewEnvelope['data']
  try {
    context = JSON.parse(new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes))
  }
  catch {
    throw new DronePreviewError('Choose a valid UTF-8 field declaration file.')
  }
  if (context?.context?.farmId !== farmId || context?.context?.fieldId !== fieldId)
    throw new DronePreviewError('The declaration names a different farm or field. Check the file or change your selection.')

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
    const message = result?.error && Object.hasOwn(failureMessages, result.error) ? failureMessages[result.error] : undefined
    throw new DronePreviewError(message ?? (response.status === 403 ? 'Reload this page to start a new planning session.' : 'The preview could not be loaded. Try again.'), response.status)
  }
  const data = result?.data, plan = data?.plan, survey = plan?.survey, selected = data?.context
  if (!data || !plan || !survey || !selected || selected.farmId !== farmId || selected.fieldId !== fieldId
    || data.dispatchPerformed !== false || data.observationPerformed !== false || data.physicalFlightEnabled !== false
    || typeof selected.declarationId !== 'string' || typeof data.geometry?.sourceReference !== 'string'
    || typeof data.source?.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(data.source.sha256)
    || ![survey.areaM2, survey.distanceM, survey.estimatedPhotos, survey.estimatedSeconds, survey.gsdM, survey.requiredWh].every(Number.isFinite)
    || !Array.isArray(survey.lanes) || !survey.lanes.length || survey.lanes.some(lane => typeof lane?.id !== 'string' || !Number.isFinite(lane.headingDeg) || !Number.isFinite(lane.lengthM))
    || !Array.isArray(plan.assumptions) || plan.assumptions.some(item => typeof item !== 'string'))
    throw new DronePreviewError('The planning service returned an invalid preview.')
  return { declarationId: selected.declarationId, sourceReference: data.geometry.sourceReference, sha256: data.source.sha256, survey, assumptions: plan.assumptions }
}
