/**
 * Potato, Root-Crop & Controlled-Atmosphere (CA) Cold-Storage Monitor.
 *
 * Prevents cold-induced sweetening (acrylamide risk in processing potatoes),
 * CO2 blackheart darkening, dew-point condensation rot, and premature sprouting.
 */

export type TuberStorageStage = 'curing' | 'cooling_ramp' | 'holding' | 'reconditioning'
export type TuberEndUse = 'table_potato' | 'processing_chips' | 'seed_potato' | 'onion_carrot'

export interface ColdStorageTuberInput {
  cropUse: TuberEndUse
  stage: TuberStorageStage
  storeTempC: number
  coolingRateCPerDay: number
  relativeHumidityPct: number
  co2Ppm: number
  roofSurfaceTempC: number
  daysSinceSproutTreatment: number
}

export interface ColdStorageTuberEvaluation {
  status: 'optimal' | 'warning' | 'critical'
  dewPointC: number
  condensationMarginC: number
  sweeteningAcrylamideRisk: boolean
  co2BlackheartRisk: boolean
  sproutTreatmentDue: boolean
  recommendedTempBandC: [number, number]
  alerts: string[]
}

function calcDewPointC(tempC: number, rhPct: number): number {
  const rh = Math.max(10, Math.min(100, rhPct))
  const a = 17.27
  const b = 237.7
  const gamma = (a * tempC) / (b + tempC) + Math.log(rh / 100)
  return Number(((b * gamma) / (a - gamma)).toFixed(2))
}

const TEMP_BANDS: Record<TuberEndUse, [number, number]> = {
  table_potato: [4.0, 6.0],
  processing_chips: [7.5, 10.0],
  seed_potato: [2.5, 4.0],
  onion_carrot: [0.5, 2.5],
}

const VALID_STAGES = new Set<TuberStorageStage>(['curing', 'cooling_ramp', 'holding', 'reconditioning'])

export function evaluateColdStorageTuber(input: ColdStorageTuberInput): ColdStorageTuberEvaluation {
  const alerts: string[] = []
  const knownUse = Object.prototype.hasOwnProperty.call(TEMP_BANDS, input.cropUse)
  const knownStage = VALID_STAGES.has(input.stage)
  const numericsOk = [
    input.storeTempC,
    input.coolingRateCPerDay,
    input.relativeHumidityPct,
    input.co2Ppm,
    input.roofSurfaceTempC,
    input.daysSinceSproutTreatment,
  ].every(v => typeof v === 'number' && Number.isFinite(v))
    && input.storeTempC >= -40 && input.storeTempC <= 50
    && input.roofSurfaceTempC >= -50 && input.roofSurfaceTempC <= 60
    && input.relativeHumidityPct >= 0 && input.relativeHumidityPct <= 100
    && input.co2Ppm >= 0
    && input.coolingRateCPerDay >= 0
    && input.daysSinceSproutTreatment >= 0

  if (!knownUse || !knownStage || !numericsOk) {
    return {
      status: 'critical',
      dewPointC: 0,
      condensationMarginC: 0,
      sweeteningAcrylamideRisk: true,
      co2BlackheartRisk: true,
      sproutTreatmentDue: false,
      recommendedTempBandC: [4.0, 6.0],
      alerts: ['Fail-closed storage alarm: unknown tuber cropUse/stage or out-of-range temperature/RH/CO2 sensor telemetry.'],
    }
  }
  const dewPointC = calcDewPointC(input.storeTempC, input.relativeHumidityPct)
  const condensationMarginC = Number((input.roofSurfaceTempC - dewPointC).toFixed(2))
  const recommendedTempBandC: [number, number] = input.stage === 'curing'
    ? [12.0, 15.0]
    : input.stage === 'reconditioning'
      ? [14.0, 18.0]
      : TEMP_BANDS[input.cropUse]

  const freezingRisk = input.storeTempC <= 0
  if (freezingRisk) {
    alerts.push(`CRITICAL freeze damage risk: store temperature (${input.storeTempC} C <= 0 C) causes cellular frost necrosis in stored tubers.`)
  }

  // Cold-induced sweetening spikes reducing sugars (acrylamide risk during frying)
  const sweeteningAcrylamideRisk = (input.cropUse === 'processing_chips' && input.storeTempC < 7.0)
    || (input.stage === 'cooling_ramp' && input.coolingRateCPerDay > 0.5)

  if (sweeteningAcrylamideRisk) {
    alerts.push('Cold-induced sweetening / acrylamide risk: keep cooling ramp <= 0.5 C/day and processing potatoes >= 7.5 C.')
  }

  const co2BlackheartRisk = input.co2Ppm > 3000
  if (co2BlackheartRisk) {
    alerts.push(`Store CO2 (${input.co2Ppm} ppm) exceeds 3000 ppm: flush ventilation to prevent blackheart and fry-color darkening.`)
  }

  if (condensationMarginC < 1.0) {
    alerts.push(`Condensation margin (${condensationMarginC} C) < 1.0 C: wet tubers trigger Erwinia soft rot and silver scurf.`)
  }

  if (input.storeTempC < recommendedTempBandC[0] - 0.5 || input.storeTempC > recommendedTempBandC[1] + 1.5) {
    alerts.push(`Store temperature (${input.storeTempC} C) outside ${recommendedTempBandC[0]}-${recommendedTempBandC[1]} C target band for ${input.cropUse} (${input.stage}).`)
  }

  const sproutTreatmentDue = input.cropUse !== 'seed_potato' && input.stage === 'holding' && input.daysSinceSproutTreatment >= 28
  if (sproutTreatmentDue) {
    alerts.push(`Sprout-suppression interval (${input.daysSinceSproutTreatment} d) >= 28 d: schedule mint-oil / ethylene / 1,4-DMN fogging.`)
  }

  let status: ColdStorageTuberEvaluation['status'] = 'optimal'
  if (freezingRisk || co2BlackheartRisk || condensationMarginC < 0.3 || (input.cropUse === 'processing_chips' && input.storeTempC < 6.0))
    status = 'critical'
  else if (alerts.length > 0)
    status = 'warning'

  return {
    status,
    dewPointC,
    condensationMarginC,
    sweeteningAcrylamideRisk,
    co2BlackheartRisk,
    sproutTreatmentDue,
    recommendedTempBandC,
    alerts,
  }
}
