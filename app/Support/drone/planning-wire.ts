import { parseJsonText } from '@stacksjs/router'

export const declarationLimit = 262_144
export const previewLimit = 524_288

const operation = 'agriculture-observation-plan'
const previewKind = 'farming-observation-planning-preview'
const identifier = /^[a-z][a-z0-9-]{0,63}$/
const configKeys = ['version', 'id', 'survey', 'parcels', 'radiometry', 'gridResolutionM']
const contextKeys = ['farmId', 'fieldId', 'declarationId']
const geometryKeys = ['frame', 'horizontalUnit', 'heightDatum', 'evidence', 'sourceReference']
const previewKeys = ['version', 'kind', 'operation', 'status', 'requestId', 'context', 'geometry', 'source', 'plan', 'ownershipVerified', 'geometryVerified', 'physicalFlightEnabled', 'observationPerformed', 'dispatchPerformed']

interface DeclaredField {
  farmId: number
  fieldId: number
  declarationId: string
}

interface PlanningDeclaration {
  requestId: string
  context: DeclaredField
  sourceReference: string
  configId: string
}

function record(value: unknown, keys: string[]): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key))
}

function isId(value: unknown): value is string {
  return typeof value === 'string' && identifier.test(value)
}

function isRowId(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0
}

function isConfig(value: unknown): value is Record<string, unknown> & { id: string } {
  return record(value, configKeys) && value.version === 1 && isId(value.id)
    && value.survey !== null && typeof value.survey === 'object' && !Array.isArray(value.survey)
    && Array.isArray(value.parcels)
    && value.radiometry !== null && typeof value.radiometry === 'object' && !Array.isArray(value.radiometry)
    && typeof value.gridResolutionM === 'number'
}

function isGeometry(value: unknown): value is Record<string, unknown> & { sourceReference: string } {
  return record(value, geometryKeys) && value.frame === 'LOCAL_NED' && value.horizontalUnit === 'm'
    && value.heightDatum === 'WGS84_ELLIPSOID' && value.evidence === 'operator-declared-metric'
    && isId(value.sourceReference)
}

function isContext(value: unknown): value is DeclaredField {
  return record(value, contextKeys) && isRowId(value.farmId) && isRowId(value.fieldId) && isId(value.declarationId)
}

const MAX_JSON_NODES = 25_000

function boundedJson(value: unknown, depth = 0, budget = { remaining: MAX_JSON_NODES }): boolean {
  if (depth > 24 || budget.remaining <= 0)
    return false
  budget.remaining--
  if (typeof value === 'number')
    return Number.isFinite(value)
  if (value !== null && typeof value === 'object') {
    for (const child of Object.values(value)) {
      if (!boundedJson(child, depth + 1, budget))
        return false
    }
  }
  return true
}

/** Scope is extracted before opening or launching the configured planner. The planner owns executable geometry and calibration validation. */
export function parsePlanningDeclaration(text: string): PlanningDeclaration {
  const value = parseJsonText(text, { rejectDuplicateKeys: true })
  if (!record(value, ['version', 'operation', 'requestId', 'context', 'geometry', 'config'])
    || value.version !== 1 || value.operation !== operation || !isId(value.requestId)
    || !isContext(value.context) || !isGeometry(value.geometry) || !isConfig(value.config) || !boundedJson(value))
    throw new TypeError('invalid-declaration')

  return { requestId: value.requestId, context: value.context, sourceReference: value.geometry.sourceReference, configId: value.config.id }
}

function matchesDeclaredField(value: unknown, declaration: PlanningDeclaration): boolean {
  return isContext(value) && value.farmId === declaration.context.farmId && value.fieldId === declaration.context.fieldId
    && value.declarationId === declaration.context.declarationId
}

function isSurvey(value: unknown): boolean {
  if (!record(value, ['version', 'config', 'areaM2', 'lanes', 'footprintM', 'gsdM', 'captureSpacingM', 'triggerIntervalMs',
    'estimatedPhotos', 'distanceM', 'estimatedSeconds', 'requiredWh', 'assumptions']) || value.version !== 1
    || !Array.isArray(value.lanes) || value.lanes.length === 0
    || value.lanes.some(lane => lane === null || typeof lane !== 'object' || Array.isArray(lane))
    || !Array.isArray(value.assumptions) || value.assumptions.some(item => typeof item !== 'string'))
    return false
  return ['areaM2', 'gsdM', 'captureSpacingM', 'triggerIntervalMs', 'estimatedPhotos', 'distanceM', 'estimatedSeconds', 'requiredWh']
    .every(key => typeof value[key] === 'number' && Number.isFinite(value[key]))
}

/** Check the v1 envelope, independently measured source digest and the read-only result flags. */
export function parsePlanningPreview(stdout: string, declaration: PlanningDeclaration, source: { sha256: string, byteLength: number }): Record<string, unknown> {
  if (!stdout.endsWith('\n') || stdout.indexOf('\n') !== stdout.length - 1)
    throw new TypeError('invalid-preview-wire')
  const value = parseJsonText(stdout.slice(0, -1), { rejectDuplicateKeys: true })
  if (!record(value, previewKeys) || value.version !== 1 || value.kind !== previewKind || value.operation !== operation
    || value.status !== 'planned' || value.requestId !== declaration.requestId || !matchesDeclaredField(value.context, declaration)
    || !isGeometry(value.geometry) || value.geometry.sourceReference !== declaration.sourceReference
    || !record(value.source, ['sha256', 'byteLength', 'encoding']) || value.source.encoding !== 'utf-8'
    || value.source.sha256 !== source.sha256 || value.source.byteLength !== source.byteLength
    || !record(value.plan, ['version', 'config', 'survey', 'assumptions']) || value.plan.version !== 1
    || !isConfig(value.plan.config) || value.plan.config.id !== declaration.configId || !isSurvey(value.plan.survey)
    || !Array.isArray(value.plan.assumptions) || value.plan.assumptions.some(item => typeof item !== 'string')
    || ['ownershipVerified', 'geometryVerified', 'physicalFlightEnabled', 'observationPerformed', 'dispatchPerformed'].some(key => value[key] !== false)
    || !boundedJson(value) || JSON.stringify(value) + '\n' !== stdout)
    throw new TypeError('invalid-preview')

  return value
}
