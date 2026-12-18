/**
 * Grain-Silo, Cold-Store & Slurry-Pit (Guellegrube) Telemetry Hazard Guard.
 *
 * Detects life-safety and harvest-loss precursors:
 * - Slurry pit (Guellegrube): lethal H2S (>= 10 ppm), explosive CH4 (>= 10% LEL),
 *   NH3 (>= 25 ppm), and oxygen depletion (O2 < 19.5%) during agitation.
 * - Grain silo: mycotoxin/spoilage risk (moisture > 14.5% or temp rise > 2 C/wk)
 *   and smoldering/self-heating fire risk (CO >= 25 ppm or hotspot > 35 C).
 * - Cold store (potato/fruit/milk): temperature band drift or compressor fault.
 */

export type StorageFacilityKind = 'slurry_pit' | 'grain_silo' | 'cold_store'

export interface StorageHazardInput {
  facilityKind: StorageFacilityKind
  facilityName: string
  // Slurry pit telemetry
  h2sPpm?: number
  ch4LelPct?: number
  nh3Ppm?: number
  o2Pct?: number
  agitatorRunning?: boolean
  // Grain silo telemetry
  grainMoisturePct?: number
  grainTempC?: number
  tempRiseCPerWeek?: number
  coPpm?: number
  // Cold store telemetry
  storeTempC?: number
  targetMinC?: number
  targetMaxC?: number
  doorOpenMinutes?: number
}

export interface StorageHazardAssessment {
  facilityKind: StorageFacilityKind
  facilityName: string
  severity: 'normal' | 'advisory' | 'critical_lockout'
  humanEntryLockout: boolean
  forcedVentilationRequired: boolean
  reasons: string[]
  recommendedActions: string[]
  evaluatedAt: string
}

export function evaluateStorageHazard(
  input: StorageHazardInput,
  nowIso = new Date().toISOString(),
): StorageHazardAssessment {
  const reasons: string[] = []
  const actions: string[] = []
  let severity: 'normal' | 'advisory' | 'critical_lockout' = 'normal'
  let humanEntryLockout = false
  let forcedVentilationRequired = false

  if (input.facilityKind === 'slurry_pit') {
    const h2s = Number(input.h2sPpm ?? 0)
    const ch4 = Number(input.ch4LelPct ?? 0)
    const nh3 = Number(input.nh3Ppm ?? 0)
    const o2 = Number(input.o2Pct ?? 20.9)

    if (h2s >= 10) {
      severity = 'critical_lockout'
      humanEntryLockout = true
      forcedVentilationRequired = true
      reasons.push(`Lethal H2S gas threshold reached (${h2s} ppm >= 10 ppm German AGW/STEL).`)
      actions.push('Evacuate pit/barn zone immediately, stop slurry agitator, and engage full cross-ventilation.')
    }
    else if (h2s >= 5) {
      severity = 'advisory'
      forcedVentilationRequired = true
      reasons.push(`Elevated H2S detected (${h2s} ppm).`)
      actions.push('Increase barn ventilation and keep personnel away from open slurry hatches.')
    }

    if (ch4 >= 10) {
      severity = 'critical_lockout'
      humanEntryLockout = true
      forcedVentilationRequired = true
      reasons.push(`Explosive methane atmosphere (${ch4}% LEL >= 10% LEL).`)
      actions.push('Isolate ignition sources and vent slurry head-space immediately.')
    }

    if (o2 < 19.5) {
      severity = 'critical_lockout'
      humanEntryLockout = true
      forcedVentilationRequired = true
      reasons.push(`Oxygen depletion hazard (O2 ${o2}% < 19.5%).`)
      actions.push('Prohibit entry without SCBA and verify mechanical air exchange.')
    }

    if (nh3 >= 25) {
      if (severity === 'normal')
        severity = 'advisory'
      forcedVentilationRequired = true
      reasons.push(`High ammonia concentration (${nh3} ppm >= 25 ppm).`)
      actions.push('Increase ventilation to protect livestock and workers.')
    }

    if (input.agitatorRunning && severity === 'normal')
      actions.push('Slurry agitator active: maintain open ventilation and monitor H2S continuously.')
  }
  else if (input.facilityKind === 'grain_silo') {
    const moisture = Number(input.grainMoisturePct ?? 13.5)
    const tempC = Number(input.grainTempC ?? 18)
    const rise = Number(input.tempRiseCPerWeek ?? 0.3)
    const co = Number(input.coPpm ?? 0)

    if (co >= 25 || tempC >= 38 || rise >= 4.0) {
      severity = 'critical_lockout'
      humanEntryLockout = true
      reasons.push(`Smoldering / self-heating silo fire precursor (CO ${co} ppm, temp ${tempC} C, +${rise} C/wk).`)
      actions.push('Alert Feuerwehr with silo fire protocol; do NOT open bottom discharge hatches abruptly.')
    }
    else if (moisture > 14.5 || rise > 2.0 || tempC > 28) {
      severity = 'advisory'
      forcedVentilationRequired = true
      reasons.push(`Grain spoilage / mycotoxin risk (moisture ${moisture}%, temp ${tempC} C, +${rise} C/wk).`)
      actions.push('Start cool-night aeration fans and schedule grain turning or drying pass.')
    }
  }
  else {
    const tempC = Number(input.storeTempC ?? 4.5)
    const minC = Number(input.targetMinC ?? 3.0)
    const maxC = Number(input.targetMaxC ?? 7.0)
    const doorMin = Number(input.doorOpenMinutes ?? 0)

    if (tempC < minC - 2 || tempC > maxC + 3 || doorMin >= 30) {
      severity = 'critical_lockout'
      reasons.push(`Cold-store critical drift (${tempC} C outside ${minC}-${maxC} C, door open ${doorMin} min).`)
      actions.push('Inspect refrigeration compressor, verify door seal, and protect stored crop quality.')
    }
    else if (tempC < minC || tempC > maxC || doorMin >= 10) {
      severity = 'advisory'
      reasons.push(`Cold-store minor drift (${tempC} C vs target ${minC}-${maxC} C).`)
      actions.push('Check cooling setpoint and close loading bay doors.')
    }
  }

  if (reasons.length === 0)
    actions.push('All monitored storage parameters are within safe operating bounds.')

  return {
    facilityKind: input.facilityKind,
    facilityName: input.facilityName.trim().slice(0, 120),
    severity,
    humanEntryLockout,
    forcedVentilationRequired,
    reasons,
    recommendedActions: actions,
    evaluatedAt: nowIso,
  }
}
