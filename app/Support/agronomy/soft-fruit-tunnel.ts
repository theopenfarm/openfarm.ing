/**
 * Soft-Fruit Polytunnel (Folientunnel) Microclimate, Botrytis Risk & Picker-Crew Sizing.
 */

export interface SoftFruitTunnelInput {
  crop: 'strawberry' | 'raspberry' | 'blueberry'
  tunnelAreaHectares: number
  peakDayTempC: number
  nightRelativeHumidityPct: number
  nightLeafDewHours: number
  expectedFlushKgPerHa: number
  pickerProductivityKgPerHour?: number
  shiftHours?: number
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
  const area = Number.isFinite(input.tunnelAreaHectares) && input.tunnelAreaHectares > 0 ? input.tunnelAreaHectares : 0
  const flushRate = Number.isFinite(input.expectedFlushKgPerHa) && input.expectedFlushKgPerHa > 0 ? input.expectedFlushKgPerHa : 0
  const peakTemp = Number.isFinite(input.peakDayTempC) ? input.peakDayTempC : 20
  const nightRh = Number.isFinite(input.nightRelativeHumidityPct) ? input.nightRelativeHumidityPct : 70
  const dewHours = Number.isFinite(input.nightLeafDewHours) && input.nightLeafDewHours >= 0 ? input.nightLeafDewHours : 0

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

  const totalHarvestFlushKg = Math.round(area * flushRate)
  const kgPerPickerHr = Number.isFinite(input.pickerProductivityKgPerHour)
    ? Math.max(3, input.pickerProductivityKgPerHour!)
    : (input.crop === 'strawberry' ? 14 : 6)
  const shiftH = Number.isFinite(input.shiftHours) ? Math.max(2, input.shiftHours!) : 7
  const requiredPickers = totalHarvestFlushKg > 0 ? Math.max(1, Math.ceil(totalHarvestFlushKg / (kgPerPickerHr * shiftH))) : 0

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
