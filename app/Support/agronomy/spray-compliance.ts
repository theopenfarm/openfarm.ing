import type { PyrethroidAzoleMixNote } from './bee-protection-b1b4'
import type { SprayLimitBreach } from './spray-limits'
import { evaluateBeeProtectionB1B4 } from './bee-protection-b1b4'
import { toSafeCsv } from '../interoperability'
import { canonicalJson, sha256Hex } from '../security/privacy'
import { wetBulbC } from './psychrometrics'
import { deltaTOf, SPRAY_LIMITS, sprayBreachReason, sprayLimitBreaches } from './spray-limits'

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
  /** Where the Delta-T itself falls; temperature and humidity have limits of their own. */
  band: 'inversion_drift_risk' | 'optimal' | 'marginal_evaporation' | 'prohibited_evaporation'
  /** True only when Delta-T, temperature and humidity all keep the shared spray limits. Wind is not judged here. */
  sprayPermitted: boolean
  limitsBroken: SprayLimitBreach[]
  advisory: string
}

/** Delta-T, temperature and humidity against the shared spray limits. */
export function evaluateDeltaTSprayWindow(airTempC: number, relativeHumidityPercent: number): DeltaTResult {
  if (!Number.isFinite(airTempC) || !Number.isFinite(relativeHumidityPercent) || relativeHumidityPercent < 0 || relativeHumidityPercent > 100) {
    return {
      airTempC: Number.NaN,
      relativeHumidityPercent: Number.NaN,
      wetBulbTempC: Number.NaN,
      deltaTC: Number.NaN,
      band: 'inversion_drift_risk',
      sprayPermitted: false,
      limitsBroken: [],
      advisory: 'Unreadable temperature or humidity: spraying blocked.',
    }
  }
  const readings = { temperatureC: airTempC, humidityPct: relativeHumidityPercent }
  const deltaT = deltaTOf(airTempC, relativeHumidityPercent)
  const limitsBroken = sprayLimitBreaches(readings)
  const deltaTC = Number(deltaT.toFixed(2))

  const band: DeltaTResult['band'] = deltaT < SPRAY_LIMITS.deltaTMinC
    ? 'inversion_drift_risk'
    : deltaT > SPRAY_LIMITS.deltaTMaxC
      ? 'prohibited_evaporation'
      : deltaT > SPRAY_LIMITS.deltaTCautionC ? 'marginal_evaporation' : 'optimal'

  const advisory = limitsBroken.length > 0
    ? `${limitsBroken.map(breach => sprayBreachReason(breach, readings)).join(' ')} Do not spray.`
    : band === 'marginal_evaporation'
      ? `Delta-T ${deltaTC} C (${SPRAY_LIMITS.deltaTCautionC}-${SPRAY_LIMITS.deltaTMaxC} C): marginal evaporation risk; use coarse anti-drift nozzles and low boom/flight height.`
      : `Delta-T ${deltaTC} C is inside the optimal ${SPRAY_LIMITS.deltaTMinC}-${SPRAY_LIMITS.deltaTCautionC} C spray window.`

  return {
    airTempC,
    relativeHumidityPercent,
    wetBulbTempC: Number(wetBulbC(airTempC, relativeHumidityPercent).toFixed(2)),
    deltaTC,
    band,
    sprayPermitted: limitsBroken.length === 0,
    limitsBroken,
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
  /** Metres to the nearest hive. Left out, a B1 or B2 pass during bee flight stays closed. */
  hiveDistanceM?: number
  beekeeperConsent?: boolean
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
    hiveDistanceM: input.hiveDistanceM,
    beekeeperConsent: input.beekeeperConsent,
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
