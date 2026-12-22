import type { IsoxmlPrescriptionRequest } from './isoxml'
import type { SprayJournalEntry } from './spray-compliance'
import { db, sqliteWriteOptions } from '@stacksjs/database'
import type { LonLat } from '../geospatial/parcel-import'
import { ringRelation } from '../geospatial/parcel-import'
import { canonicalJson, sha256Hex } from '../security/privacy'
import { keptUntilYearEnd, STATUTORY_RETENTION } from '../statutory-retention'
import { generateSignedIsoxmlBundle } from './isoxml'
import { listFieldSprayLockouts } from './phi-rei-lockout'
import { buildSprayJournal } from './spray-compliance'

interface Approval {
  prescription: IsoxmlPrescriptionRequest
  mapId: number
  missionId: number
  approvedAt: string
  approvedBy: number
  seasonHistoryRef: string
  setbackSurveyRef: string
  revision: string
}

/** The last day the law wants the record of a spray kept. */
function sprayKeptUntil(sprayedAt: string): string {
  const day = keptUntilYearEnd(sprayedAt, STATUTORY_RETENTION.plantProtection.yearsAfterYear)
  if (!day)
    throw new RangeError('Supply the time of the spray.')
  return day
}

function required(value: unknown, label: string): string {
  if (typeof value !== 'string' || !value.trim() || value.length > 200)
    throw new RangeError(`Supply ${label}.`)
  return value.trim()
}

function measure(value: unknown, label: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0)
    throw new RangeError(`Supply a non-negative measurement for ${label}.`)
  return value
}

async function context(farmId: number, fieldId: number, mapId: number) {
  const field = await db.selectFrom('fields').selectAll().where('farm_id', '=', farmId)
    .where('id', '=', fieldId).where('status', '=', 'active').where('deleted_at', 'is', null).executeTakeFirst() as any
  const map = await db.selectFrom('treatment_maps').selectAll().where('id', '=', mapId)
    .where('field_id', '=', fieldId).where('status', '=', 'ready').executeTakeFirst() as any
  if (!field?.world_geometry || !map?.mission_id || !map.product)
    throw new RangeError('Select a ready map on an active, surveyed field.')
  const mission = await db.selectFrom('missions').selectAll().where('id', '=', Number(map.mission_id))
    .where('field_id', '=', fieldId).where('farm_id', '=', farmId).where('status', '=', 'complete').executeTakeFirst()
  if (!mission)
    throw new RangeError('This map lacks a completed survey on the selected field.')
  return { field, map }
}

function revisionOf(approval: Omit<Approval, 'revision'>, field: any): string {
  return sha256Hex(canonicalJson({ approval, exclusions: field.exclusions, geometry: field.world_geometry }))
}

export async function approvePrescription(farmId: number, fieldId: number, mapId: number, operatorId: number, data: Record<string, any>) {
  return db.transaction(async () => {
    const { field, map } = await context(farmId, fieldId, mapId)
    if (map.approval_snapshot)
      throw new RangeError('Approve a new map version for changes.')
    const geometry = JSON.parse(field.world_geometry)
    const farm = await db.selectFrom('farms').selectAll().where('id', '=', farmId).executeTakeFirst() as any
    const prescription: IsoxmlPrescriptionRequest = {
      farmId, fieldId, fieldName: field.name, crop: field.crop, farmName: farm.name,
      fieldBoundary: geometry.ring, excludedRings: geometry.holes, fieldHectares: field.hectares,
      productKind: data.productKind, productName: map.product, deliveryMode: 'tractor_isobus',
      seasonNitrogenAppliedKgHa: measure(data.seasonNitrogenAppliedKgHa, 'season nitrogen'),
      ...(data.productKind === 'nitrogen_fertiliser'
        ? { nitrogenRequirementKgHa: measure(data.nitrogenRequirementKgHa, 'the field\'s nitrogen requirement') }
        : {}),
      nitrogenFraction: data.nitrogenFraction,
      zones: data.zones,
    }
    const bundle = generateSignedIsoxmlBundle(prescription)
    if (!bundle.ok)
      throw new RangeError(bundle.safety.violations.join(' '))
    // Imported holes already reduce net field area. Additional local hazards
    // must be covered by zero-rate zones, never an active treatment polygon.
    const hazards = JSON.parse(field.exclusions || '[]')
    if (!Array.isArray(hazards))
      throw new RangeError('Review field exclusions.')
    for (const item of hazards) {
      const local = item?.ring ?? item
      if (!Array.isArray(local) || local.length < 3 || !Array.isArray(geometry.bbox))
        throw new RangeError('Review field exclusions against the survey.')
      const [west, south, east, north] = geometry.bbox
      const hazard: LonLat[] = local.map(([x, y]: LonLat) => {
        if (!Number.isFinite(x) || !Number.isFinite(y))
          throw new RangeError('Invalid exclusion coordinates.')
        return [Number((west + (x - 0.04) / 0.92 * (east - west)).toFixed(7)), Number((north - (y - 0.04) / 0.92 * (north - south)).toFixed(7))]
      })
      if (prescription.zones.some(z => z.ratePerHa > 0 && ringRelation(z.polygon!, hazard) !== 'outside'))
        throw new RangeError('Active treatment overlaps a field exclusion.')
    }
    const treated = prescription.zones.reduce((sum, z) => sum + (z.ratePerHa > 0 ? z.areaHa! : 0), 0)
    if (Math.abs(treated - Number(map.treated_hectares)) > 0.01 || Math.abs(Number(map.field_hectares) - field.hectares) > 0.01)
      throw new RangeError('The prescription and surveyed map areas differ.')
    const snapshot = {
      prescription, mapId, missionId: Number(map.mission_id), approvedBy: operatorId, approvedAt: new Date().toISOString(),
      seasonHistoryRef: required(data.seasonHistoryRef, 'the season history reference'),
      setbackSurveyRef: required(data.setbackSurveyRef, 'the setback survey reference'),
    }
    const approval = { ...snapshot, revision: revisionOf(JSON.parse(JSON.stringify(snapshot)), field) }
    const saved = await db.updateTable('treatment_maps').set({ zones: JSON.stringify(prescription.zones), approval_snapshot: JSON.stringify(approval) } as any)
      .where('id', '=', mapId).where('status', '=', 'ready').where('approval_snapshot', 'is', null).returning(['id']).executeTakeFirst()
    if (!saved)
      throw new RangeError('Map changed while approving.')
    return approval
  }, sqliteWriteOptions())
}

export async function approvedPrescription(farmId: number, fieldId: number, mapId: number): Promise<Approval> {
  const { field, map } = await context(farmId, fieldId, mapId)
  if (!map.approval_snapshot)
    throw new RangeError('No approved prescription on this map.')
  const approval = JSON.parse(map.approval_snapshot) as Approval
  const { revision, ...snapshot } = approval
  const p = snapshot.prescription
  if (snapshot.mapId !== mapId || snapshot.missionId !== map.mission_id || p.fieldId !== fieldId || p.farmId !== farmId
    || p.crop !== field.crop || p.fieldHectares !== field.hectares || p.productName !== map.product
    || JSON.stringify(p.zones) !== map.zones || revisionOf(snapshot, field) !== revision)
    throw new RangeError('The field or map changed. Review a new revision.')
  return approval
}

/** Resolve current revisions again on download, even after a successful listing. */
export async function prescriptionChoices(farmId: number) {
  const rows = await db.selectFrom('treatment_maps').innerJoin('missions', 'missions.id', '=', 'treatment_maps.mission_id')
    .select(['treatment_maps.id as id', 'treatment_maps.field_id as field_id'])
    .where('missions.farm_id', '=', farmId).where('treatment_maps.status', '=', 'ready')
    .where('treatment_maps.approval_snapshot', 'is not', null).execute()
  const choices: Record<number, { id: number, product: string }[]> = {}
  for (const row of rows) {
    const fieldId = Number(row.field_id)
    try {
      const { mapId, prescription } = await approvedPrescription(farmId, fieldId, Number(row.id))
      const options = choices[fieldId] ?? []
      options.push({ id: mapId, product: prescription.productName })
      choices[fieldId] = options
    }
    catch (error) {
      if (!(error instanceof RangeError)) throw error
    }
  }
  return choices
}

export async function confirmSpray(farmId: number, fieldId: number, mapId: number, operatorId: number, data: Record<string, any>) {
  return db.transaction(async () => {
    // Read in the write transaction, so a lockout voided meanwhile cannot be cited.
    const locks = listFieldSprayLockouts(farmId, fieldId)
    const { prescription: p, revision, approvedAt } = await approvedPrescription(farmId, fieldId, mapId)
    const lock = locks.find(l => l.id === data.lockoutId)
    if (p.productKind !== 'plant_protection' || data.revision !== revision || !lock || lock.productName !== p.productName
      || lock.fieldId !== fieldId || lock.farmId !== farmId || Date.parse(lock.sprayedAt) < Date.parse(approvedAt)
      || !Number.isFinite(Date.parse(lock.sprayedAt)) || Date.parse(lock.sprayedAt) > Date.now())
      throw new RangeError('Link the approved spray revision and its matching application lockout.')
    // One recorded spray is evidence for one map. Checked here, inside the
    // write transaction, so a second map gets a plain answer, not the unique
    // index's error.
    const claimed = await db.selectFrom('confirmed_applications').select(['treatment_map_id']).where('lockout_id', '=', lock.id).executeTakeFirst()
    if (claimed)
      throw new RangeError('This application is already recorded against another map. Link the spray made for this map.')
    const treatedHectares = measure(data.treatedHectares, 'treated hectares')
    const rateLPerHa = measure(data.rateLPerHa, 'litres per hectare')
    if (!treatedHectares || treatedHectares > p.fieldHectares! || !rateLPerHa || !['B1', 'B2', 'B3', 'B4'].includes(data.beeClass))
      throw new RangeError('Verify actual area, application rate and bee class.')
    const entry: SprayJournalEntry = {
      entryId: lock.id, mapId, revision, operatorId, appliedAt: lock.sprayedAt,
      fieldName: p.fieldName, crop: p.crop, productName: p.productName, treatedHectares, rateLPerHa,
      bvlRegistrationNo: required(data.bvlRegistrationNo, 'product registration'),
      operatorCertificateId: required(data.operatorCertificateId, 'operator certificate'),
      beeClass: data.beeClass, windSpeedMs: measure(data.windSpeedMs, 'wind speed'),
      deltaTC: measure(data.deltaTC, 'Delta-T'), waterwayBufferM: measure(data.waterwayBufferM, 'waterway buffer'),
      retainUntil: sprayKeptUntil(lock.sprayedAt),
    }
    const updated = await db.updateTable('treatment_maps').set({ status: 'applied', treated_hectares: treatedHectares })
      .where('id', '=', mapId).where('status', '=', 'ready').returning(['id']).executeTakeFirst()
    if (!updated)
      throw new RangeError('Map is no longer ready.')
    await db.insertInto('confirmed_applications').values({
      lockout_id: lock.id, farm_id: farmId, field_id: fieldId, treatment_map_id: mapId, applied_at: entry.appliedAt, recorded_at: new Date().toISOString(),
      operator_id: operatorId, evidence: JSON.stringify(entry),
    }).execute()
    return entry
  }, sqliteWriteOptions())
}

interface NitrogenEntry {
  entryId: string
  appliedAt: string
  mapId: number
  revision: string
  operatorId: number
  treatedHectares: number
  rateKgNHa: number
  unit: 'kg_n_ha'
}

/**
 * Whether a confirmed application's evidence records a nitrogen dressing, not
 * a spray. Every figure about spraying leaves these out, so the dashboard and
 * the holding report count the same passes.
 */
export function isNitrogenEvidence(entry: unknown): boolean {
  return typeof entry === 'object' && entry !== null && 'rateKgNHa' in entry
}

export async function confirmNitrogen(farmId: number, fieldId: number, mapId: number, operatorId: number, data: Record<string, any>) {
  return db.transaction(async () => {
    const { prescription, revision, approvedAt } = await approvedPrescription(farmId, fieldId, mapId)
    const treatedHectares = measure(data.treatedHectares, 'treated hectares')
    const rateKgNHa = measure(data.rateKgNHa, 'kg N/ha')
    const applied = new Date(data.appliedAt)
    if (prescription.productKind !== 'nitrogen_fertiliser' || data.revision !== revision || data.unit !== 'kg_n_ha'
      || !treatedHectares || treatedHectares > prescription.fieldHectares! || !rateKgNHa
      || !Number.isFinite(applied.getTime()) || applied.toISOString() !== data.appliedAt || applied < new Date(approvedAt) || applied > new Date())
      throw new RangeError('Verify nitrogen revision, actual area, rate, unit and UTC application time.')
    const entry: NitrogenEntry = { entryId: `N:${mapId}`, appliedAt: applied.toISOString(), mapId, revision, operatorId, treatedHectares, rateKgNHa, unit: 'kg_n_ha' }
    const updated = await db.updateTable('treatment_maps').set({ status: 'applied', treated_hectares: treatedHectares })
      .where('id', '=', mapId).where('status', '=', 'ready').returning(['id']).executeTakeFirst()
    if (!updated)
      throw new RangeError('Map is no longer ready.')
    await db.insertInto('confirmed_applications').values({
      lockout_id: entry.entryId, farm_id: farmId, field_id: fieldId, treatment_map_id: mapId, applied_at: entry.appliedAt,
      recorded_at: new Date().toISOString(), operator_id: operatorId, evidence: JSON.stringify(entry),
    }).execute()
    return entry
  }, sqliteWriteOptions())
}

export async function applicationHistory(farmId: number, name: string, from?: string, until?: string, now = new Date()) {
  const end = until ? new Date(until) : now
  const start = from ? new Date(from) : new Date(end)
  if (!from)
    start.setUTCFullYear(start.getUTCFullYear() - 3)
  if (!(start < end) || end > now)
    throw new RangeError('Provide a valid historical reporting interval.')
  return db.transaction(async () => {
    const entries: SprayJournalEntry[] = []
    const passes: { fieldId: number, hectares: number, nitrogenKg: number | null }[] = []
    const incomplete = await db.selectFrom('treatment_maps').innerJoin('missions', 'missions.id', '=', 'treatment_maps.mission_id')
      .leftJoin('confirmed_applications', 'confirmed_applications.treatment_map_id', '=', 'treatment_maps.id')
      .select(['missions.id']).where('missions.farm_id', '=', farmId).where('treatment_maps.status', '=', 'applied')
      .where('confirmed_applications.id', 'is', null).limit(1).executeTakeFirst()
    if (incomplete)
      throw new Error('Reconcile applied maps without recorded application evidence before export.')
    let cursor = 0
    while (true) {
      const rows = await db.selectFrom('confirmed_applications').selectAll()
        .where('farm_id', '=', farmId).where('applied_at', '>=', start.toISOString()).where('applied_at', '<=', end.toISOString())
        .where('id', '>', cursor).orderBy('id', 'asc').limit(200).execute() as any[]
      if (!rows.length)
        break
      const maps = await db.selectFrom('treatment_maps').innerJoin('missions', 'missions.id', '=', 'treatment_maps.mission_id')
        .select(['treatment_maps.id as id', 'treatment_maps.field_id as field_id', 'missions.field_id as parcel', 'treatment_maps.approval_snapshot as approval_snapshot'])
        .where('missions.farm_id', '=', farmId).where('treatment_maps.id', 'in', rows.map(r => r.treatment_map_id)).execute() as any[]
      for (const row of rows) {
        const entry = JSON.parse(row.evidence) as SprayJournalEntry | NitrogenEntry
        const map = maps.find(m => m.id === row.treatment_map_id && m.field_id === row.field_id)
        if (!map || map.parcel !== row.field_id || entry.entryId !== row.lockout_id || !entry.revision
          || !Number.isFinite(entry.treatedHectares) || entry.treatedHectares <= 0 || entry.mapId !== map.id || JSON.parse(map.approval_snapshot)?.revision !== entry.revision
          || entry.appliedAt !== row.applied_at || entry.operatorId !== row.operator_id || row.id <= cursor)
          throw new Error('Inconsistent application history.')
        const nitrogen = row.lockout_id === `N:${map.id}`
        if (nitrogen !== isNitrogenEvidence(entry))
          throw new Error('Application type mismatch.')
        if ('rateKgNHa' in entry) {
          if (entry.unit !== 'kg_n_ha' || !Number.isFinite(entry.rateKgNHa) || entry.rateKgNHa <= 0)
            throw new Error('Invalid nitrogen application.')
          passes.push({ fieldId: row.field_id, hectares: entry.treatedHectares, nitrogenKg: entry.rateKgNHa * entry.treatedHectares })
        }
        else {
          if (!entry.productName || !entry.operatorCertificateId || !entry.bvlRegistrationNo || !entry.fieldName || !entry.crop
            || ![entry.rateLPerHa, entry.windSpeedMs, entry.deltaTC, entry.waterwayBufferM].every(n => Number.isFinite(n) && n >= 0)
            || !['B1', 'B2', 'B3', 'B4'].includes(entry.beeClass) || !entry.rateLPerHa || !entry.retainUntil)
            throw new Error('Incomplete spray application.')
          // Entries recorded before the period was counted from the year's end say too early a day.
          entries.push({ ...entry, retainUntil: sprayKeptUntil(entry.appliedAt) })
          passes.push({ fieldId: row.field_id, hectares: entry.treatedHectares, nitrogenKg: null })
        }
        cursor = row.id
      }
    }
    const journal = buildSprayJournal(name, entries, now, { from: start.toISOString(), until: end.toISOString(), sourceCount: entries.length })
    return { passes, journal }
  }, sqliteWriteOptions())
}

export async function sprayJournal(...args: Parameters<typeof applicationHistory>) {
  return (await applicationHistory(...args)).journal
}
