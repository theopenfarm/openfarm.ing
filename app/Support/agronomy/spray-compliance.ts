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

export type BeeHazardClass = 'B1' | 'B2' | 'B4'

export interface BeeProtectionInput {
  beeClass: BeeHazardClass
  cropFloweringOrHoneydew: boolean
  floweringWeedsInField: boolean
  localHour24: number
  isAfterEveningBeeFlight?: boolean
}

export interface BeeProtectionVerdict {
  allowed: boolean
  beeClass: BeeHazardClass
  regulation: 'Bienenschutzverordnung (BienSchV)'
  recommendedWindow: string
  reason: string
}

export function evaluateBeeProtectionGate(input: BeeProtectionInput): BeeProtectionVerdict {
  const validClasses: readonly BeeHazardClass[] = ['B1', 'B2', 'B4']
  if (!validClasses.includes(input.beeClass)) {
    return {
      allowed: false,
      beeClass: 'B1',
      regulation: 'Bienenschutzverordnung (BienSchV)',
      recommendedWindow: 'Prohibited until valid BVL bee hazard class (B1/B2/B4) is verified',
      reason: `BienSchV fail-closed block: unrecognized bee hazard class "${String(input.beeClass)}".`,
    }
  }
  if (!Number.isFinite(input.localHour24) || input.localHour24 < 0 || input.localHour24 >= 24) {
    return {
      allowed: false,
      beeClass: input.beeClass,
      regulation: 'Bienenschutzverordnung (BienSchV)',
      recommendedWindow: 'Provide valid local hour (0-23)',
      reason: 'BienSchV fail-closed block: invalid localHour24 value.',
    }
  }

  const activeFlowers = input.cropFloweringOrHoneydew || input.floweringWeedsInField
  // BienSchV §2(2): B2 products on flowering crops are strictly limited to post-evening-bee-flight until 23:00 local time
  const withinStatutoryEveningWindow = input.localHour24 >= 18 && input.localHour24 < 23
  const afterBeeFlight = input.isAfterEveningBeeFlight !== undefined
    ? (input.isAfterEveningBeeFlight && withinStatutoryEveningWindow)
    : (input.localHour24 >= 20 && input.localHour24 < 23)

  if (input.beeClass === 'B4') {
    return {
      allowed: true,
      beeClass: 'B4',
      regulation: 'Bienenschutzverordnung (BienSchV)',
      recommendedWindow: 'Any compliant weather window',
      reason: 'B4 classification (non-hazardous to bees at registered rate).',
    }
  }

  if (input.beeClass === 'B1' && activeFlowers) {
    return {
      allowed: false,
      beeClass: 'B1',
      regulation: 'Bienenschutzverordnung (BienSchV)',
      recommendedWindow: 'Prohibited while flowering crop or flowering weeds are present',
      reason: 'BienSchV hard block: B1 bee-hazardous product cannot be applied to flowering crops, honeydew stands, or flowering weeds.',
    }
  }

  if (input.beeClass === 'B2' && activeFlowers && !afterBeeFlight) {
    return {
      allowed: false,
      beeClass: 'B2',
      regulation: 'Bienenschutzverordnung (BienSchV)',
      recommendedWindow: 'After daily bee flight (post-sunset until 23:00 local time)',
      reason: 'BienSchV daytime block: B2 product on flowering stand is only permitted after evening bee flight ends (up to 23:00).',
    }
  }

  return {
    allowed: true,
    beeClass: input.beeClass,
    regulation: 'Bienenschutzverordnung (BienSchV)',
    recommendedWindow: activeFlowers ? 'Post-sunset evening window (until 23:00)' : 'Standard weather window',
    reason: activeFlowers
      ? `${input.beeClass} application permitted inside post-bee-flight evening window.`
      : `${input.beeClass} application permitted because neither flowering crop nor flowering weeds are present.`,
  }
}

export interface SprayJournalEntry {
  entryId: string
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
) {
  const core = {
    standard: 'PflSchG §11 / EU 1107/2009 Art. 67',
    retentionYears: 3,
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
      'statutory_retain_until',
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
      e.retainUntil,
    ]),
  )

  return {
    ...core,
    journalSha256: sha256Hex(canonicalJson(core)),
    csv,
  }
}
