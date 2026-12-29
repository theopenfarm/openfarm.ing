import { db } from '@stacksjs/database'
import { parseStoredTimestamp } from '../stored-time'

/** The findings a spray is meant to change. */
const SPRAYED_FOR = ['weed', 'disease', 'pest']

export interface FieldLook {
  flownAt: string
  findings: number
  /** Affected area per hectare flown, or null when the flight recorded no hectares. */
  areaM2PerHa: number | null
}

export interface TreatmentEffect {
  id: number
  fieldId: number
  product: string
  appliedAt: string
  before: FieldLook
  after: FieldLook | null
  /** `sprayed_again`: another spray came before the next flight, so neither can be told from the other. */
  state: 'compared' | 'waiting' | 'sprayed_again'
  /** Change of the affected area per hectare, in percent. Null when either flight cannot give one. */
  changePercent: number | null
}

const atMs = (value: unknown) => parseStoredTimestamp(value == null ? null : String(value)) ?? Number.NaN

/**
 * What the latest sprays of a holding did: the survey each was planned from
 * against the next flight of the same kind over the same field. Only the kinds
 * found before are counted after, so a disease that arrives later is not held
 * against a weed spray, and dismissed findings count on neither side.
 *
 * `fieldIds` null means every field, an empty list none.
 */
export async function treatmentEffects(farmId: number, fieldIds: number[] | null, limit = 20): Promise<TreatmentEffect[]> {
  if (fieldIds?.length === 0)
    return []
  let query = db.selectFrom('confirmed_applications').leftJoin('treatment_maps', 'treatment_maps.id', '=', 'confirmed_applications.treatment_map_id')
    .select(['confirmed_applications.id as id', 'confirmed_applications.lockout_id as lockout_id', 'confirmed_applications.field_id as field_id', 'confirmed_applications.applied_at as applied_at', 'treatment_maps.mission_id as mission_id', 'treatment_maps.product as product'])
    .where('confirmed_applications.farm_id', '=', farmId)
  if (fieldIds)
    query = query.where('confirmed_applications.field_id', 'in', fieldIds)
  const sprays = (await query.execute() as Record<string, unknown>[])
    // One made without a map has no survey to compare with, but still counts as a later spray of the field.
    // A nitrogen dressing is confirmed under an `N:` number and treats no finding.
    .filter(row => !String(row.lockout_id).startsWith('N:'))
    .map(row => ({ id: Number(row.id), fieldId: Number(row.field_id), missionId: Number(row.mission_id), product: String(row.product ?? ''), appliedAt: String(row.applied_at), atMs: atMs(row.applied_at) }))
    .sort((a, b) => b.atMs - a.atMs || b.id - a.id)
  if (sprays.length === 0)
    return []

  const flights = (await db.selectFrom('missions').select(['id', 'field_id', 'purpose', 'flown_at', 'hectares_covered'])
    .where('farm_id', '=', farmId).where('status', '=', 'complete').where('field_id', 'in', [...new Set(sprays.map(spray => spray.fieldId))]).execute() as Record<string, unknown>[])
    .map(row => ({ id: Number(row.id), fieldId: Number(row.field_id), purpose: String(row.purpose), flownAt: String(row.flown_at ?? ''), atMs: atMs(row.flown_at), hectares: Number(row.hectares_covered ?? 0) }))
    .filter(flight => Number.isFinite(flight.atMs))
    .sort((a, b) => a.atMs - b.atMs || a.id - b.id)

  const effects: TreatmentEffect[] = []
  for (const spray of sprays) {
    if (effects.length >= limit)
      break
    const survey = flights.find(flight => flight.id === spray.missionId && flight.fieldId === spray.fieldId)
    if (!survey)
      continue
    const found = await findings(survey.id, SPRAYED_FOR)
    if (found.length === 0)
      continue
    const before = look(survey, found)
    const next = flights.find(flight => flight.fieldId === spray.fieldId && flight.purpose === survey.purpose && flight.atMs > spray.atMs)
    const again = sprays.some(other => other.id !== spray.id && other.fieldId === spray.fieldId && other.atMs >= spray.atMs && (!next || other.atMs < next.atMs))
    const after = next && !again ? look(next, await findings(next.id, [...new Set(found.map(finding => finding.kind))])) : null
    effects.push({
      id: spray.id,
      fieldId: spray.fieldId,
      product: spray.product,
      appliedAt: spray.appliedAt,
      before,
      after,
      state: again ? 'sprayed_again' : after ? 'compared' : 'waiting',
      changePercent: before.areaM2PerHa && after?.areaM2PerHa != null ? (after.areaM2PerHa / before.areaM2PerHa - 1) * 100 : null,
    })
  }
  return effects
}

async function findings(missionId: number, kinds: string[]): Promise<{ kind: string, areaM2: number }[]> {
  const rows = await db.selectFrom('detections').select(['kind', 'area_m2']).where('mission_id', '=', missionId)
    .where('kind', 'in', kinds as any).where('status', '!=', 'dismissed').execute() as Record<string, unknown>[]
  return rows.map(row => ({ kind: String(row.kind), areaM2: Number(row.area_m2 ?? 0) }))
}

function look(flight: { flownAt: string, hectares: number }, found: { areaM2: number }[]): FieldLook {
  return {
    flownAt: flight.flownAt,
    findings: found.length,
    areaM2PerHa: flight.hectares > 0 ? found.reduce((sum, finding) => sum + finding.areaM2, 0) / flight.hectares : null,
  }
}
