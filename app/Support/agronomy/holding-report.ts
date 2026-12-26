import { db } from '@stacksjs/database'
import { applicationHistory } from './applications'
import { computeSustainabilityLedger } from './sustainability'

type Pass = Awaited<ReturnType<typeof applicationHistory>>['passes'][number]

export function passSummary(passes: Pass[], areas: Map<number, number>) {
  const byField = new Map<number, number>()
  const largest = new Map<number, number>()
  let applied = 0
  for (const pass of passes) {
    byField.set(pass.fieldId, (byField.get(pass.fieldId) ?? 0) + pass.hectares)
    largest.set(pass.fieldId, Math.max(largest.get(pass.fieldId) ?? 0, pass.hectares))
    applied += pass.hectares
  }
  // Two partial passes may overlap arbitrarily. Only a full pass resolves the union.
  // Areas are compared within floating-point noise, not bit for bit.
  const same = (a: number, b: number | undefined) => b !== undefined && Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(b))
  let unique = 0
  for (const [id, area] of largest) {
    if (!same(area, byField.get(id)) && !same(area, areas.get(id)))
      return { byField, applied, unique: null }
    unique += area
  }
  return { byField, applied, unique }
}

export function nutrientTotals(passes: Pass[]) {
  const parcels = new Map<number, number>()
  for (const p of passes) {
    if (p.nitrogenKg !== null)
      parcels.set(p.fieldId, (parcels.get(p.fieldId) ?? 0) + p.nitrogenKg)
  }
  return {
    parcels: Array.from(parcels, ([fieldId, mineralNitrogenKg]) => ({ fieldId, mineralNitrogenKg })),
    mineralNitrogenKg: parcels.size ? [...parcels.values()].reduce((a, b) => a + b, 0) : null,
    organicManureNitrogenKg: null, harvestNitrogenOfftakeKg: null, mineralP2o5Kg: null, organicP2o5Kg: null, harvestP2o5OfftakeKg: null,
  }
}

export function periodFor(now: Date) {
  return { from: new Date(Date.UTC(now.getUTCFullYear(), 0, 1)).toISOString(), until: now.toISOString() }
}

/**
 * `scope` limits the report to a team member's fields: undefined or null for
 * the whole holding, an empty list for no field at all.
 */
export async function holdingReport(farmId: number, farmName: string, now = new Date(), scope?: number[] | null, from = periodFor(now).from) {
  const until = now.toISOString()
  return db.transaction(async () => {
    const { journal, passes } = await applicationHistory(farmId, farmName, from, until, now)
    const rows = await db.selectFrom('fields').select(['id', 'hectares']).where('farm_id', '=', farmId)
      .where('deleted_at', 'is', null).where('status', '=', 'active').execute()
    const allowed = (id: number) => !scope || scope.includes(id)
    const areas = new Map<number, number>()
    for (const r of rows) {
      if (allowed(Number(r.id)))
        areas.set(Number(r.id), Number(r.hectares))
    }
    const totalHectares = [...areas.values()].reduce((a, b) => a + b, 0)
    const missions = await db.unsafe<{ field_id: number, purpose: string, hectares_covered: number | null, findings: number, treated: number | null, unresolved: number | null }>(`SELECT m.field_id, m.purpose, m.hectares_covered,
      COUNT(d.id) AS findings, SUM(CASE WHEN d.status = 'treated' THEN 1 ELSE 0 END) AS treated,
      SUM(CASE WHEN d.status = 'open' THEN 1 ELSE 0 END) AS unresolved
      FROM missions m LEFT JOIN detections d ON d.mission_id = m.id AND d.field_id = m.field_id
      WHERE m.farm_id = ? AND m.status = 'complete' AND m.flown_at >= ? AND m.flown_at <= ?
      GROUP BY m.id, m.field_id, m.purpose, m.hectares_covered`, [farmId, from, until])
    const surveyed = new Map<number, number>()
    let detectionsTotal = 0
    let detectionsTreated = 0
    let openDetections = 0
    let flightsCompleted = 0
    for (const m of missions) {
      const id = Number(m.field_id)
      if (!allowed(id)) continue
      flightsCompleted++
      detectionsTotal += Number(m.findings)
      detectionsTreated += Number(m.treated)
      openDetections += Number(m.unresolved)
      const covered = Number(m.hectares_covered ?? 0)
      if (['scouting', 'plant-disease-detection', 'targeted-weed-control', 'field-mapping', 'pest-monitoring'].includes(m.purpose)
        && areas.has(id) && covered > 0 && covered <= areas.get(id)!)
        surveyed.set(id, Math.max(surveyed.get(id) ?? 0, covered))
    }
    const scoped = passes.filter(p => allowed(p.fieldId))
    const sprays = passSummary(scoped.filter(p => p.nitrogenKg === null), areas)
    const scoutedHectares = [...surveyed.values()].reduce((a, b) => a + b, 0)
    const ledger = computeSustainabilityLedger({ farmName, totalHectares, scoutedHectares, treatedHectares: sprays.unique ?? sprays.applied,
      detectionsTotal, detectionsTreated, uncertainOverlap: sprays.unique === null, treatmentsRecorded: sprays.applied > 0 })
    return { ledger, journal: scope ? null : journal, nutrient: { from, until, ...nutrientTotals(scoped) },
      activity: { from, until, flightsCompleted, openDetections, detectionsTotal, detectionsTreated, scoutedHectares, scoutingBasis: 'largest confirmed survey per field', sprayPassHectares: sprays.applied, uniqueSprayedHectares: sprays.unique } }
  })
}
