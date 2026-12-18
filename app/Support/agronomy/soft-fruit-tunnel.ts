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
  const pollenSterilityHeatAlert = input.peakDayTempC > 28
  if (pollenSterilityHeatAlert) {
    advisories.push(`Tunnel temperature (${input.peakDayTempC} C > 28 C): open gable doors/sidewalls fully to prevent blossom pollen sterility and soft-berry bruising.`)
  }

  let botrytisRisk: SoftFruitTunnelEvaluation['botrytisRisk'] = 'low'
  if (input.nightRelativeHumidityPct >= 90 && input.nightLeafDewHours >= 6) {
    botrytisRisk = 'high'
    advisories.push(`High Botrytis cinerea gray-mold pressure (${input.nightRelativeHumidityPct}% RH, ${input.nightLeafDewHours} h dew): run dawn ventilation purge and harvest before 11:00.`)
  }
  else if (input.nightRelativeHumidityPct >= 82 || input.nightLeafDewHours >= 4) {
    botrytisRisk = 'moderate'
  }

  const totalHarvestFlushKg = Math.round(Math.max(0.05, input.tunnelAreaHectares) * Math.max(0, input.expectedFlushKgPerHa))
  const kgPerPickerHr = Math.max(3, input.pickerProductivityKgPerHour ?? (input.crop === 'strawberry' ? 14 : 6))
  const shiftH = Math.max(2, input.shiftHours ?? 7)
  const requiredPickers = Math.max(1, Math.ceil(totalHarvestFlushKg / (kgPerPickerHr * shiftH)))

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
