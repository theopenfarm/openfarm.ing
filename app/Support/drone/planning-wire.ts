import { Buffer } from 'node:buffer'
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

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function record(value: unknown, keys: string[]): value is Record<string, unknown> {
  return isPlainObject(value)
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
    && isPlainObject(value.survey)
    && Array.isArray(value.parcels) && value.parcels.length > 0 && value.parcels.every(isPlainObject)
    && isPlainObject(value.radiometry)
    && typeof value.gridResolutionM === 'number' && Number.isFinite(value.gridResolutionM) && value.gridResolutionM > 0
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
  if (Buffer.byteLength(text, 'utf8') > declarationLimit)
    throw new TypeError('invalid-declaration')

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

function isPositiveFinite(value: unknown): boolean {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
}

function isNonNegativeFinite(value: unknown): boolean {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
}

/** A planned survey, in the shape `isSurvey` checks. */
export interface PlanningSurvey {
  version: 1
  config: Record<string, unknown>
  areaM2: number
  lanes: Record<string, unknown>[]
  footprintM: Record<string, unknown> | number
  gsdM: number
  captureSpacingM: number
  triggerIntervalMs: number
  estimatedPhotos: number
  distanceM: number
  estimatedSeconds: number
  requiredWh: number
  assumptions: string[]
}

/** A planning preview, in the shape `parsePlanningPreview` checks. */
export interface PlanningPreview extends Record<string, unknown> {
  status: 'planned'
  plan: { version: 1, config: Record<string, unknown>, survey: PlanningSurvey, assumptions: string[] }
}

function isSurvey(value: unknown): value is PlanningSurvey {
  if (!record(value, ['version', 'config', 'areaM2', 'lanes', 'footprintM', 'gsdM', 'captureSpacingM', 'triggerIntervalMs',
    'estimatedPhotos', 'distanceM', 'estimatedSeconds', 'requiredWh', 'assumptions']) || value.version !== 1
    || !isPlainObject(value.config)
    || !(isPlainObject(value.footprintM) || isPositiveFinite(value.footprintM))
    || !Array.isArray(value.lanes) || value.lanes.length === 0
    || value.lanes.some(lane => !isPlainObject(lane))
    || !Array.isArray(value.assumptions) || value.assumptions.some(item => typeof item !== 'string'))
    return false

  if (!['areaM2', 'gsdM', 'captureSpacingM', 'triggerIntervalMs'].every(key => isPositiveFinite(value[key])))
    return false
  if (!['distanceM', 'estimatedSeconds', 'requiredWh'].every(key => isNonNegativeFinite(value[key])))
    return false
  if (typeof value.estimatedPhotos !== 'number' || !Number.isSafeInteger(value.estimatedPhotos) || value.estimatedPhotos < 0)
    return false

  return true
}

/** Check the v1 envelope, independently measured source digest and the read-only result flags. */
export function parsePlanningPreview(stdout: string, declaration: PlanningDeclaration, source: { sha256: string, byteLength: number }): PlanningPreview {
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

  // Every field PlanningPreview names was checked above.
  return value as PlanningPreview
}
