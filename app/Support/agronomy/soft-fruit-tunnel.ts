/**
 * Soft-Fruit Polytunnel (Folientunnel) Microclimate, Botrytis Risk & Picker-Crew Sizing.
 */

import { AssessmentRefusal } from '../assessment-refusal'

export interface SoftFruitTunnelInput {
  crop: 'strawberry' | 'raspberry' | 'blueberry'
  tunnelAreaHectares: number
  peakDayTempC: number
  nightRelativeHumidityPct: number
  nightLeafDewHours: number
  expectedFlushKgPerHa: number
  pickerProductivityKgPerHour: number
  shiftHours: number
}

export interface SoftFruitTunnelEvaluation {
  pollenSterilityHeatAlert: boolean
  botrytisRisk: 'low' | 'moderate' | 'high'
  totalHarvestFlushKg: number
  requiredPickers: number
  ventilationAction: 'normal' | 'open_sidewalls_full' | 'dehumidify_morning_purge'
  advisories: string[]
}

export function evaluateSoftFruitTunnel(input: SoftFruitTunnelInput): SoftFruitTunnelEvaluation {
  const advisories: string[] = []
  // A tunnel nobody measured is not a cool, dry one: unreadable figures are refused.
  const { tunnelAreaHectares: area, expectedFlushKgPerHa: flushRate, peakDayTempC: peakTemp, nightRelativeHumidityPct: nightRh, nightLeafDewHours: dewHours } = input
  const figures = [area, flushRate, peakTemp, nightRh, dewHours, input.pickerProductivityKgPerHour, input.shiftHours]
  if (!figures.every(v => typeof v === 'number' && Number.isFinite(v))
    || area <= 0 || flushRate < 0 || nightRh < 0 || nightRh > 100 || dewHours < 0
    || input.pickerProductivityKgPerHour <= 0 || input.shiftHours <= 0)
    throw new AssessmentRefusal('Tunnel figures must be numbers: area, picking rate and shift above 0, humidity 0-100 %, dew hours and flush of 0 or more.')

  const pollenSterilityHeatAlert = peakTemp > 28
  if (pollenSterilityHeatAlert) {
    advisories.push(`Tunnel temperature (${peakTemp} C > 28 C): open gable doors/sidewalls fully to prevent blossom pollen sterility and soft-berry bruising.`)
  }

  let botrytisRisk: SoftFruitTunnelEvaluation['botrytisRisk'] = 'low'
  if (nightRh >= 90 && dewHours >= 6) {
    botrytisRisk = 'high'
    advisories.push(`High Botrytis cinerea gray-mold pressure (${nightRh}% RH, ${dewHours} h dew): run dawn ventilation purge and harvest before 11:00.`)
  }
  else if (nightRh >= 82 || dewHours >= 4) {
    botrytisRisk = 'moderate'
  }

  const flushKg = area * flushRate
  const totalHarvestFlushKg = Math.round(flushKg)
  const requiredPickers = Math.ceil(flushKg / (input.pickerProductivityKgPerHour * input.shiftHours))

  const ventilationAction: SoftFruitTunnelEvaluation['ventilationAction'] = pollenSterilityHeatAlert
    ? 'open_sidewalls_full'
    : botrytisRisk === 'high'
      ? 'dehumidify_morning_purge'
      : 'normal'

  return {
    pollenSterilityHeatAlert,
    botrytisRisk,
    totalHarvestFlushKg,
    requiredPickers,
    ventilationAction,
    advisories,
  }
}
