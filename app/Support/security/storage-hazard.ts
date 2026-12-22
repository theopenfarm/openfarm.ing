/**
 * Grain-Silo, Cold-Store & Slurry-Pit (Guellegrube) Telemetry Hazard Guard.
 *
 * Detects life-safety and harvest-loss precursors:
 * - Slurry pit (Guellegrube): lethal H2S (>= 10 ppm), explosive CH4 (>= 10% LEL),
 *   NH3 (>= 25 ppm), and oxygen depletion (O2 < 19.5%) during agitation.
 * - Grain silo: mycotoxin/spoilage risk (moisture > 14.5% or temp rise > 2 C/wk)
 *   and smoldering/self-heating fire risk (CO >= 25 ppm or hotspot > 35 C).
 * - Cold store (potato/fruit/milk): temperature band drift or compressor fault.
 *
 * A dead or missing sensor is never read as clean air. Each kind of facility
 * has readings it cannot be judged without; when one is missing or impossible
 * the answer is a lockout that says the air was not measured.
 */

export const STORAGE_FACILITY_KINDS = ['slurry_pit', 'grain_silo', 'cold_store'] as const
export type StorageFacilityKind = typeof STORAGE_FACILITY_KINDS[number]

/** What each reading can physically be. Anything else is a sensor fault, not a measurement. */
export const STORAGE_READING_RANGES = {
  h2sPpm: { min: 0, max: 1_000_000 },
  // Pure methane is 20 times its lower explosive limit, so more than 100 % LEL is a real reading.
  ch4LelPct: { min: 0, max: 2300 },
  nh3Ppm: { min: 0, max: 1_000_000 },
  o2Pct: { min: 0, max: 100 },
  grainMoisturePct: { min: 0, max: 100 },
  grainTempC: { min: -50, max: 1000 },
  tempRiseCPerWeek: { min: -100, max: 1000 },
  coPpm: { min: 0, max: 1_000_000 },
  storeTempC: { min: -60, max: 100 },
  targetMinC: { min: -60, max: 60 },
  targetMaxC: { min: -60, max: 60 },
  doorOpenMinutes: { min: 0, max: 100_000 },
} as const

type StorageReading = keyof typeof STORAGE_READING_RANGES

const READING_LABELS: Record<StorageReading, string> = {
  h2sPpm: 'hydrogen sulphide (H2S)',
  ch4LelPct: 'methane (CH4)',
  nh3Ppm: 'ammonia (NH3)',
  o2Pct: 'oxygen (O2)',
  grainMoisturePct: 'grain moisture',
  grainTempC: 'grain temperature',
  tempRiseCPerWeek: 'weekly temperature rise',
  coPpm: 'carbon monoxide (CO)',
  storeTempC: 'store temperature',
  targetMinC: 'lower target temperature',
  targetMaxC: 'upper target temperature',
  doorOpenMinutes: 'door-open time',
}

/** The readings each facility cannot be judged without. */
export const REQUIRED_STORAGE_READINGS: Record<StorageFacilityKind, readonly StorageReading[]> = {
  slurry_pit: ['h2sPpm', 'o2Pct'],
  grain_silo: ['grainMoisturePct', 'grainTempC', 'tempRiseCPerWeek', 'coPpm'],
  cold_store: ['storeTempC', 'targetMinC', 'targetMaxC'],
}

/** Readings that are worth having; without them the answer says what was not measured. */
const OPTIONAL_STORAGE_READINGS: Record<StorageFacilityKind, readonly StorageReading[]> = {
  slurry_pit: ['ch4LelPct', 'nh3Ppm'],
  grain_silo: ['o2Pct'],
  cold_store: ['doorOpenMinutes'],
}

const MIN_SAFE_O2_PCT = 19.5
/** Fresh air holds 20.9 % oxygen. More than this is a faulty sensor or an enriched, fire-prone atmosphere. */
const MAX_SAFE_O2_PCT = 23.5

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
  /** False when a reading this kind of facility cannot be judged without is missing or impossible. */
  assessed: boolean
  notMeasured: StorageReading[]
  reasons: string[]
  recommendedActions: string[]
  evaluatedAt: string
}

const CRITICAL = { severity: 'critical_lockout', humanEntryLockout: true } as const

export function evaluateStorageHazard(
  input: StorageHazardInput,
  nowIso = new Date().toISOString(),
): StorageHazardAssessment {
  const reasons: string[] = []
  const actions: string[] = []
  const state: Pick<StorageHazardAssessment, 'severity' | 'humanEntryLockout' | 'forcedVentilationRequired'> = {
    severity: 'normal',
    humanEntryLockout: false,
    forcedVentilationRequired: false,
  }
  const raiseToAdvisory = () => {
    if (state.severity === 'normal')
      state.severity = 'advisory'
  }
  const result = (assessed: boolean, notMeasured: StorageReading[]): StorageHazardAssessment => ({
    facilityKind: input.facilityKind,
    facilityName: input.facilityName.trim().slice(0, 120),
    ...state,
    assessed,
    notMeasured,
    reasons,
    recommendedActions: actions,
    evaluatedAt: nowIso,
  })

  if (!STORAGE_FACILITY_KINDS.includes(input.facilityKind)) {
    Object.assign(state, CRITICAL)
    reasons.push('Unknown kind of facility: nothing was assessed.')
    actions.push('Do not enter. Say whether this is a slurry pit, a grain silo or a cold store.')
    return result(false, [])
  }

  /** The reading, or null when there is none that can be believed. */
  const read = (key: StorageReading): number | null => {
    const value = input[key]
    const { min, max } = STORAGE_READING_RANGES[key]
    return typeof value === 'number' && value >= min && value <= max ? value : null
  }
  const missingRequired = REQUIRED_STORAGE_READINGS[input.facilityKind].filter(key => read(key) === null)
  const missingOptional = OPTIONAL_STORAGE_READINGS[input.facilityKind].filter(key => read(key) === null)
  const figure = (value: number | null, unit: string) => value === null ? 'not measured' : `${value}${unit}`
  const names = (keys: readonly StorageReading[]) => keys.map(key => READING_LABELS[key]).join(', ')

  if (input.facilityKind === 'slurry_pit') {
    const h2s = read('h2sPpm')
    const ch4 = read('ch4LelPct')
    const nh3 = read('nh3Ppm')
    const o2 = read('o2Pct')

    if (h2s !== null && h2s >= 10) {
      Object.assign(state, CRITICAL, { forcedVentilationRequired: true })
      reasons.push(`Lethal H2S gas threshold reached (${h2s} ppm >= 10 ppm German AGW/STEL).`)
      actions.push('Evacuate pit/barn zone immediately, stop slurry agitator, and engage full cross-ventilation.')
    }
    else if (h2s !== null && h2s >= 5) {
      raiseToAdvisory()
      state.forcedVentilationRequired = true
      reasons.push(`Elevated H2S detected (${h2s} ppm).`)
      actions.push('Increase barn ventilation and keep personnel away from open slurry hatches.')
    }

    if (ch4 !== null && ch4 >= 10) {
      Object.assign(state, CRITICAL, { forcedVentilationRequired: true })
      reasons.push(`Explosive methane atmosphere (${ch4}% LEL >= 10% LEL).`)
      actions.push('Isolate ignition sources and vent slurry head-space immediately.')
    }

    if (o2 !== null && o2 < MIN_SAFE_O2_PCT) {
      Object.assign(state, CRITICAL, { forcedVentilationRequired: true })
      reasons.push(`Oxygen depletion hazard (O2 ${o2}% < ${MIN_SAFE_O2_PCT}%).`)
      actions.push('Prohibit entry without SCBA and verify mechanical air exchange.')
    }
    else if (o2 !== null && o2 > MAX_SAFE_O2_PCT) {
      Object.assign(state, CRITICAL)
      reasons.push(`O2 ${o2}% is more than air holds: a faulty sensor, or an atmosphere that feeds fire.`)
      actions.push('Do not enter. Test the oxygen sensor in fresh air and measure again.')
    }

    if (nh3 !== null && nh3 >= 25) {
      raiseToAdvisory()
      state.forcedVentilationRequired = true
      reasons.push(`High ammonia concentration (${nh3} ppm >= 25 ppm).`)
      actions.push('Increase ventilation to protect livestock and workers.')
    }

    if (input.agitatorRunning && state.severity === 'normal')
      actions.push('Slurry agitator active: maintain open ventilation and monitor H2S continuously.')
  }
  else if (input.facilityKind === 'grain_silo') {
    const moisture = read('grainMoisturePct')
    const tempC = read('grainTempC')
    const rise = read('tempRiseCPerWeek')
    const co = read('coPpm')
    const o2 = read('o2Pct')

    if ((co !== null && co >= 25) || (tempC !== null && tempC >= 38) || (rise !== null && rise >= 4.0)) {
      Object.assign(state, CRITICAL)
      reasons.push(`Smoldering / self-heating silo fire precursor (CO ${figure(co, ' ppm')}, temp ${figure(tempC, ' C')}, weekly rise ${figure(rise, ' C')}).`)
      actions.push('Alert Feuerwehr with silo fire protocol; do NOT open bottom discharge hatches abruptly.')
    }
    else if ((moisture !== null && moisture > 14.5) || (rise !== null && rise > 2.0) || (tempC !== null && tempC > 28)) {
      state.severity = 'advisory'
      state.forcedVentilationRequired = true
      reasons.push(`Grain spoilage / mycotoxin risk (moisture ${figure(moisture, '%')}, temp ${figure(tempC, ' C')}, weekly rise ${figure(rise, ' C')}).`)
      actions.push('Start cool-night aeration fans and schedule grain turning or drying pass.')
    }

    // Stored grain breathes out CO2 and uses up oxygen, so a silo is not safe to enter on grain readings alone.
    if (o2 !== null && (o2 < MIN_SAFE_O2_PCT || o2 > MAX_SAFE_O2_PCT)) {
      Object.assign(state, CRITICAL)
      reasons.push(`Unsafe silo atmosphere (O2 ${o2}%, breathable air holds ${MIN_SAFE_O2_PCT} to ${MAX_SAFE_O2_PCT}%).`)
      actions.push('Do not enter without SCBA, a harness and a second person outside.')
    }
    else if (o2 === null) {
      raiseToAdvisory()
      state.humanEntryLockout = true
      reasons.push('Oxygen (O2) in the silo was not measured.')
      actions.push('Do not enter the silo until its oxygen has been measured.')
    }
  }
  else {
    const tempC = read('storeTempC')
    const minC = read('targetMinC')
    const maxC = read('targetMaxC')
    const doorMin = read('doorOpenMinutes')
    const target = `${minC ?? 'not given'} to ${maxC ?? 'not given'} C`
    const drift = (margin: { below: number, above: number }) => tempC !== null
      && ((minC !== null && tempC < minC - margin.below) || (maxC !== null && tempC > maxC + margin.above))

    if (drift({ below: 2, above: 3 }) || (doorMin !== null && doorMin >= 30)) {
      state.severity = 'critical_lockout'
      reasons.push(`Cold-store critical drift (temperature ${figure(tempC, ' C')}, target ${target}, door open ${figure(doorMin, ' min')}).`)
      actions.push('Inspect refrigeration compressor, verify door seal, and protect stored crop quality.')
    }
    else if (drift({ below: 0, above: 0 }) || (doorMin !== null && doorMin >= 10)) {
      state.severity = 'advisory'
      reasons.push(`Cold-store minor drift (temperature ${figure(tempC, ' C')}, target ${target}, door open ${figure(doorMin, ' min')}).`)
      actions.push('Check cooling setpoint and close loading bay doors.')
    }
  }

  if (missingRequired.length > 0) {
    // No answer about the air is an answer about entry: stay out.
    state.severity = 'critical_lockout'
    state.humanEntryLockout = input.facilityKind !== 'cold_store'
    reasons.unshift(`Not measured: ${names(missingRequired)}.`)
    actions.unshift(input.facilityKind === 'cold_store'
      ? 'Not assessed. Read the store temperature and its target band, then check again.'
      : 'Do not enter: not measured. Get a working reading first.')
  }
  else if (input.facilityKind === 'slurry_pit' && missingOptional.length > 0) {
    raiseToAdvisory()
    reasons.push(`Not measured: ${names(missingOptional)}.`)
    if (missingOptional.includes('ch4LelPct'))
      actions.push('Treat methane as present: keep flames, sparks and running engines away.')
  }

  if (reasons.length === 0)
    actions.push(missingOptional.length === 0 ? 'All monitored storage parameters are within safe operating bounds.' : `The readings given are within bounds. Not measured: ${names(missingOptional)}.`)

  return result(missingRequired.length === 0, [...missingRequired, ...missingOptional])
}
