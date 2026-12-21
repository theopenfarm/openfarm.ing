import type { PyrethroidAzoleMixNote } from './bee-protection-b1b4'
import { evaluateBeeProtectionB1B4 } from './bee-protection-b1b4'
import { toSafeCsv } from '../interoperability'
import { canonicalJson, sha256Hex } from '../security/privacy'

/**
 * European & German Precision Spraying Compliance Engines:
 * 1. Delta-T (`T_dry - T_wet`) droplet evaporation & inversion drift window
 * 2. German `Bienenschutzverordnung` (`B1` / `B2` / `B4`) bee-flight gate
 * 3. Statutory 3-year `PflSchG §11` Spray Application Journal (`Spritzbuch`)
 */

export interface DeltaTResult {
  airTempC: number
  relativeHumidityPercent: number
  wetBulbTempC: number
  deltaTC: number
  band: 'inversion_drift_risk' | 'optimal' | 'marginal_evaporation' | 'prohibited_evaporation'
  sprayPermitted: boolean
  advisory: string
}

/**
 * Stull (2011) empirical wet-bulb temperature approximation for field Delta-T.
 */
export function evaluateDeltaTSprayWindow(airTempC: number, relativeHumidityPercent: number): DeltaTResult {
  if (!Number.isFinite(airTempC) || !Number.isFinite(relativeHumidityPercent)) {
    return {
      airTempC: Number.NaN,
      relativeHumidityPercent: Number.NaN,
      wetBulbTempC: Number.NaN,
      deltaTC: Number.NaN,
      band: 'inversion_drift_risk',
      sprayPermitted: false,
      advisory: 'Non-finite temperature or humidity sensor input: spraying blocked.',
    }
  }
  const rh = Math.max(5, Math.min(100, relativeHumidityPercent))
  const t = airTempC
  const wetBulb = t * Math.atan(0.151977 * Math.sqrt(rh + 8.313659))
    + Math.atan(t + rh)
    - Math.atan(rh - 1.676331)
    + 0.00391838 * (rh ** 1.5) * Math.atan(0.023101 * rh)
    - 4.686035

  const wetBulbTempC = Math.round(wetBulb * 10) / 10
  const deltaTC = Math.round(Math.max(0, t - wetBulb) * 10) / 10

  let band: DeltaTResult['band'] = 'optimal'
  let sprayPermitted = true
  let advisory = `Delta-T ${deltaTC} C is inside the optimal 2-8 C spray window.`

  if (deltaTC < 2.0) {
    band = 'inversion_drift_risk'
    sprayPermitted = false
    advisory = `Delta-T ${deltaTC} C (< 2.0 C): high humidity or temperature inversion risk; fine droplets can drift off-target. Delay application.`
  }
  else if (deltaTC > 10.0) {
    band = 'prohibited_evaporation'
    sprayPermitted = false
    advisory = `Delta-T ${deltaTC} C (> 10.0 C): rapid droplet evaporation causes poor coverage and vapor drift. Wait for cooler evening air.`
  }
  else if (deltaTC > 8.0) {
    band = 'marginal_evaporation'
    sprayPermitted = true
    advisory = `Delta-T ${deltaTC} C (8-10 C): marginal evaporation risk; use coarse anti-drift nozzles and low boom/flight height.`
  }

  return {
    airTempC: t,
    relativeHumidityPercent: rh,
    wetBulbTempC,
    deltaTC,
    band,
    sprayPermitted,
    advisory,
  }
}

export type BeeHazardClass = 'B1' | 'B2' | 'B3' | 'B4'

export interface BeeProtectionInput {
  beeClass: BeeHazardClass
  cropFloweringOrHoneydew: boolean
  floweringWeedsInField: boolean
  localHour24: number
  isAfterEveningBeeFlight?: boolean
  sunsetHourLocal24?: number
  tankMixContainsPyrethroid?: boolean
  tankMixContainsAzoleFungicide?: boolean
  pyrethroidMixNote?: PyrethroidAzoleMixNote
  tankMixContainsOtherInsecticide?: boolean
}

export interface BeeProtectionVerdict {
  allowed: boolean
  beeClass: BeeHazardClass
  regulation: 'Bienenschutzverordnung (BienSchV)'
  recommendedWindow: string
  reason: string
}

export function evaluateBeeProtectionGate(input: BeeProtectionInput): BeeProtectionVerdict {
  const result = evaluateBeeProtectionB1B4({
    parcelName: '',
    productBeeClass: input.beeClass,
    cropFlowering: input.cropFloweringOrHoneydew,
    floweringWeedsPresent: input.floweringWeedsInField,
    aphidHoneydewPresent: false,
    applicationHourLocal24: input.localHour24,
    isAfterEveningBeeFlight: input.isAfterEveningBeeFlight,
    sunsetHourLocal24: input.sunsetHourLocal24,
    tankMixContainsPyrethroid: input.tankMixContainsPyrethroid === true,
    tankMixContainsAzoleFungicide: input.tankMixContainsAzoleFungicide === true,
    pyrethroidMixNote: input.pyrethroidMixNote,
    tankMixContainsOtherInsecticide: input.tankMixContainsOtherInsecticide === true,
  })
  return {
    allowed: result.applicationPermitted,
    beeClass: result.effectiveBeeClass,
    regulation: 'Bienenschutzverordnung (BienSchV)',
    recommendedWindow: result.allowedWindow,
    reason: [...result.violations, ...result.recommendations].join(' '),
  }
}

export interface SprayJournalEntry {
  entryId: string
  mapId?: number
  revision?: string
  operatorId?: number
  appliedAt: string
  fieldName: string
  crop: string
  treatedHectares: number
  productName: string
  bvlRegistrationNo: string
  rateLPerHa: number
  beeClass: BeeHazardClass
  operatorCertificateId: string
  windSpeedMs: number
  deltaTC: number
  waterwayBufferM: number
  retainUntil: string
}

export function buildSprayJournal(
  farmName: string,
  entries: readonly SprayJournalEntry[],
  now = new Date(),
  interval?: { from: string, until: string, sourceCount: number },
) {
  const core = {
    standard: 'PflSchG §11 / EU 1107/2009 Art. 67',
    retentionYears: 3,
    ...(interval ? { interval } : {}),
    farmName,
    generatedAt: now.toISOString(),
    entryCount: entries.length,
    totalTreatedHectares: Math.round(entries.reduce((acc, e) => acc + e.treatedHectares, 0) * 100) / 100,
    entries,
  }

  const csv = toSafeCsv(
    [
      'entry_id',
      'applied_at',
      'field_name',
      'crop',
      'treated_ha',
      'product_name',
      'bvl_reg_no',
      'rate_l_per_ha',
      'bee_class',
      'operator_sachkunde_id',
      'wind_ms',
      'delta_t_c',
      'waterway_buffer_m',
      'statutory_retain_until', 'map_id', 'revision', 'operator_id',
    ],
    entries.map(e => [
      e.entryId,
      e.appliedAt,
      e.fieldName,
      e.crop,
      e.treatedHectares,
      e.productName,
      e.bvlRegistrationNo,
      e.rateLPerHa,
      e.beeClass,
      e.operatorCertificateId,
      e.windSpeedMs,
      e.deltaTC,
      e.waterwayBufferM,
      e.retainUntil, e.mapId ?? '', e.revision ?? '', e.operatorId ?? '',
    ]),
  )

  return {
    ...core,
    journalSha256: sha256Hex(canonicalJson(core)),
    csv,
  }
}
