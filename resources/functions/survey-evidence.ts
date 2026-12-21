export type SurveyStatus = 'completed' | 'incomplete' | 'aborted' | 'blocked'

export interface SurveyReceipt {
  id: number
  status: SurveyStatus
  createdAt: string
  attemptSha256: string
  sourceSha256: string
  verifierSha256: string
  summary: {
    status: SurveyStatus
    captures: number
    datasetFiles: number
    fieldAreaM2: number
    observedAreaM2: number
    synthetic: true
    physicalFlightEnabled: false
  }
}

export interface SurveyFile {
  id: number
  path: string
  byteLength: number
  sha256: string
}

export interface SurveyEvidence extends SurveyReceipt {
  farmId: number
  fieldId: number
  files: SurveyFile[]
}

const base = '/api/agriculture/survey-evidence'
const isId = (value: number) => Number.isSafeInteger(value) && value > 0
const isDigest = (value: string) => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)
const isCount = (value: number) => Number.isSafeInteger(value) && value >= 0

function isReceipt(row: SurveyReceipt) {
  const summary = row?.summary
  return row && summary && isId(row.id) && ['completed', 'incomplete', 'aborted', 'blocked'].includes(row.status)
    && typeof row.createdAt === 'string' && [row.attemptSha256, row.sourceSha256, row.verifierSha256].every(isDigest)
    && summary.status === row.status && summary.synthetic === true && summary.physicalFlightEnabled === false
    && isCount(summary.captures) && isCount(summary.datasetFiles) && Number.isFinite(summary.fieldAreaM2) && summary.fieldAreaM2 > 0
    && Number.isFinite(summary.observedAreaM2) && summary.observedAreaM2 >= 0
    && summary.observedAreaM2 <= summary.fieldAreaM2 * (1 + 1e-9)
}

export function surveyControlValue(event: Event) {
  const target = event.currentTarget
  return target instanceof HTMLInputElement || target instanceof HTMLSelectElement ? target.value : ''
}

export function surveyFieldScope(scope: string) {
  const [farmId, fieldId] = scope.split(':').map(Number)
  return /^\d+:\d+$/.test(scope) && farmId && fieldId && isId(farmId) && isId(fieldId) ? { farmId, fieldId } : null
}

/** Why loading survey evidence failed; the page shows each in its own language. */
export type SurveyEvidenceFailure = 'session-expired' | 'not-found' | 'load-failed' | 'list-invalid' | 'evidence-invalid'

export class SurveyEvidenceError extends Error {
  readonly code: SurveyEvidenceFailure
  readonly status?: number

  constructor(code: SurveyEvidenceFailure, status?: number) {
    super(code)
    this.name = 'SurveyEvidenceError'
    this.code = code
    this.status = status
  }
}

function combinedSignal(signal: AbortSignal, timeoutMs = 20_000): AbortSignal {
  return typeof AbortSignal.any === 'function' && typeof AbortSignal.timeout === 'function'
    ? AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)])
    : signal
}

async function privateData(path: string, signal: AbortSignal) {
  const response = await fetch(path, {
    credentials: 'same-origin', cache: 'no-store', headers: { Accept: 'application/json' }, signal: combinedSignal(signal),
  })
  if (response.status === 401)
    throw new SurveyEvidenceError('session-expired', 401)
  if (response.status === 404)
    throw new SurveyEvidenceError('not-found', 404)
  if (!response.ok)
    throw new SurveyEvidenceError('load-failed', response.status)
  return (await response.json())?.data
}

export async function requestSurveyReceipts(farmId: number, fieldId: number, signal: AbortSignal): Promise<SurveyReceipt[]> {
  const data = await privateData(`${base}/fields/${farmId}/${fieldId}`, signal)
  if (!Array.isArray(data) || !data.every(isReceipt))
    throw new SurveyEvidenceError('list-invalid')
  return data
}

export async function requestSurveyEvidence(id: number, farmId: number, fieldId: number, signal: AbortSignal): Promise<SurveyEvidence> {
  const data: SurveyEvidence = await privateData(`${base}/${id}`, signal)
  if (!isReceipt(data) || data.id !== id || data.farmId !== farmId || data.fieldId !== fieldId
    || !Array.isArray(data.files) || !data.files.every(file => file && isId(file.id) && typeof file.path === 'string' && isCount(file.byteLength) && isDigest(file.sha256)))
    throw new SurveyEvidenceError('evidence-invalid')
  return data
}

export function surveyFileUrl(evidenceId: number, fileId: number) {
  return `${base}/${evidenceId}/files/${fileId}`
}

/** When a survey was imported, in the page's language (`en_GB` and `de-DE` both work as the locale). */
export function surveyImportDate(value: string, locale: string) {
  const date = new Date(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(?:\.\d+)?$/.test(value) ? `${value.replace(' ', 'T')}Z` : value)
  return Number.isNaN(date.valueOf()) ? value : new Intl.DateTimeFormat(locale.replace('_', '-'), { dateStyle: 'medium', timeStyle: 'short' }).format(date)
}

/** A file size in the page's language: "1,5 MiB" in German and Dutch. */
export function surveySize(bytes: number, locale: string) {
  if (bytes < 1024) return `${bytes} B`
  const format = new Intl.NumberFormat(locale.replace('_', '-'), { minimumFractionDigits: 1, maximumFractionDigits: 1 })
  if (bytes < 1048576) return `${format.format(bytes / 1024)} KiB`
  return `${format.format(bytes / 1048576)} MiB`
}
