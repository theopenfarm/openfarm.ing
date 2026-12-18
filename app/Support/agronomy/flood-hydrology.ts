/**
 * Flash-Flood, USDA SCS Curve-Number (CN) Runoff & Lowland Paddock Evacuation Guard.
 */

export type HydrologicSoilGroup = 'A' | 'B' | 'C' | 'D'
export type AntecedentMoistureCondition = 'AMC_I_DRY' | 'AMC_II_NORMAL' | 'AMC_III_WET'

export interface FloodHydrologyInput {
  catchmentHectares: number
  forecastRainfallMm24h: number
  soilGroup: HydrologicSoilGroup
  antecedentMoisture: AntecedentMoistureCondition
  riverGaugeCm: number
  leveeCrestCm: number
  riverRiseCmPerHour: number
  livestockPresentInFloodplain: boolean
  polderPumpsOnline: number
  polderPumpsRequired: number
}

export interface FloodHydrologyEvaluation {
  curveNumber: number
  runoffDepthMm: number
  runoffVolumeM3: number
  breachEtaHours: number | null
  alertLevel: 'normal' | 'watch' | 'warning' | 'evacuate_paddocks'
  evacuateLivestock: boolean
  polderPumpReady: boolean
  advisories: string[]
}

const BASE_CN_II: Record<HydrologicSoilGroup, number> = {
  A: 62,
  B: 74,
  C: 82,
  D: 87,
}

function adjustCnForAmc(cn2: number, amc: AntecedentMoistureCondition): number {
  if (amc === 'AMC_I_DRY')
    return Math.round((4.2 * cn2) / (10 - 0.058 * cn2))
  if (amc === 'AMC_III_WET')
    return Math.round((23 * cn2) / (10 + 0.13 * cn2))
  return cn2
}

const VALID_AMC = new Set<AntecedentMoistureCondition>(['AMC_I_DRY', 'AMC_II_NORMAL', 'AMC_III_WET'])

export function evaluateFloodHydrology(input: FloodHydrologyInput): FloodHydrologyEvaluation {
  const validSoilGroup = Object.prototype.hasOwnProperty.call(BASE_CN_II, input.soilGroup)
  const validAmc = VALID_AMC.has(input.antecedentMoisture)
  const numericsOk = [
    input.catchmentHectares,
    input.forecastRainfallMm24h,
    input.riverGaugeCm,
    input.leveeCrestCm,
    input.riverRiseCmPerHour,
    input.polderPumpsOnline,
    input.polderPumpsRequired,
  ].every(v => typeof v === 'number' && Number.isFinite(v))
    && input.catchmentHectares > 0
    && input.forecastRainfallMm24h >= 0
    && input.polderPumpsOnline >= 0
    && input.polderPumpsRequired >= 0

  if (!validSoilGroup || !validAmc || !numericsOk) {
    return {
      curveNumber: 98,
      runoffDepthMm: 0,
      runoffVolumeM3: 0,
      breachEtaHours: 0,
      alertLevel: 'evacuate_paddocks',
      evacuateLivestock: Boolean(input.livestockPresentInFloodplain),
      polderPumpReady: false,
      advisories: ['Fail-closed flood hydrology alert: invalid soil group/AMC or non-finite river/rainfall gauge telemetry.'],
    }
  }

  const cn = Math.max(30, Math.min(98, adjustCnForAmc(BASE_CN_II[input.soilGroup], input.antecedentMoisture)))
  // SCS-CN equation in mm: S = (25400 / CN) - 254, Ia = 0.2 * S, Q = (P - Ia)^2 / (P - Ia + S)
  const sMm = (25_400 / cn) - 254
  const iaMm = 0.2 * sMm
  const pMm = Math.max(0, input.forecastRainfallMm24h)
  const runoffDepthMm = pMm > iaMm
    ? Number((Math.pow(pMm - iaMm, 2) / (pMm - iaMm + sMm)).toFixed(1))
    : 0
  // 1 mm over 1 ha = 10 m^3
  const runoffVolumeM3 = Math.round(runoffDepthMm * Math.max(0.1, input.catchmentHectares) * 10)

  const freeboardCm = input.leveeCrestCm - input.riverGaugeCm
  const breachEtaHours = freeboardCm <= 0
    ? 0
    : input.riverRiseCmPerHour > 0
      ? Number(Math.max(0, freeboardCm / input.riverRiseCmPerHour).toFixed(1))
      : null

  const polderPumpReady = input.polderPumpsOnline >= input.polderPumpsRequired
  const advisories: string[] = []

  if (!polderPumpReady) {
    advisories.push(`Polder pumping deficit (${input.polderPumpsOnline}/${input.polderPumpsRequired} pumps online): inspect backup generator before storm peak.`)
  }
  if (runoffDepthMm >= 25) {
    advisories.push(`High surface runoff (${runoffDepthMm} mm / ${runoffVolumeM3} m^3): clear culverts and retention basin spillways.`)
  }

  let alertLevel: FloodHydrologyEvaluation['alertLevel'] = 'normal'
  if (freeboardCm <= 25 || (breachEtaHours !== null && breachEtaHours <= 6) || runoffDepthMm >= 45)
    alertLevel = 'evacuate_paddocks'
  else if (freeboardCm <= 60 || (breachEtaHours !== null && breachEtaHours <= 12) || runoffDepthMm >= 25)
    alertLevel = 'warning'
  else if (freeboardCm <= 100 || runoffDepthMm >= 12)
    alertLevel = 'watch'

  const evacuateLivestock = input.livestockPresentInFloodplain && (alertLevel === 'evacuate_paddocks' || alertLevel === 'warning')
  if (evacuateLivestock) {
    advisories.push('Trigger immediate HerdMove emergency relocation out of lowland floodplain paddocks to high ground.')
  }

  return {
    curveNumber: cn,
    runoffDepthMm,
    runoffVolumeM3,
    breachEtaHours,
    alertLevel,
    evacuateLivestock,
    polderPumpReady,
    advisories,
  }
}
