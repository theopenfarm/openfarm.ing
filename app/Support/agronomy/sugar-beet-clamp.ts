/**
 * Sugar Beet Cercospora, Field-Edge Clamp (Ruebenmiete) Frost & Tare-Weight Logistics.
 */

export interface SugarBeetClampInput {
  grossBeetTonnes: number
  dirtTarePct: number
  sugarContentPct: number
  clampCoreTempC: number
  forecastMinAirTempC: number
  daysInClamp: number
  fleeceCoverDeployed: boolean
  cercosporaInfectedLeavesPct?: number
  truckPayloadTonnes?: number
}

export interface SugarBeetClampEvaluation {
  cleanBeetTonnes: number
  estimatedSugarLossPct: number
  recoverableSugarTonnes: number
  fleeceCoverRequired: boolean
  cercosporaActionDue: boolean
  requiredTruckloads: number
  alerts: string[]
}

export function evaluateSugarBeetClamp(input: SugarBeetClampInput): SugarBeetClampEvaluation {
  const alerts: string[] = []
  const tare = Math.max(0, Math.min(35, input.dirtTarePct))
  const cleanBeetTonnes = Number((Math.max(0, input.grossBeetTonnes) * (1 - tare / 100)).toFixed(1))

  // Respiration sucrose loss climbs sharply above 8 C (~0.012% abs sugar/day at 5 C, ~0.035%/day at 12 C)
  const dailyLossRate = input.clampCoreTempC <= 4 ? 0.01 : input.clampCoreTempC <= 8 ? 0.018 : 0.038
  const estimatedSugarLossPct = Number((dailyLossRate * Math.max(0, input.daysInClamp)).toFixed(2))
  const effectiveSugarPct = Math.max(8, input.sugarContentPct - estimatedSugarLossPct)
  const recoverableSugarTonnes = Number((cleanBeetTonnes * (effectiveSugarPct / 100)).toFixed(2))

  const fleeceCoverRequired = input.forecastMinAirTempC <= -2 && !input.fleeceCoverDeployed
  if (fleeceCoverRequired) {
    alerts.push(`Frost forecast (${input.forecastMinAirTempC} C) <= -2 C: deploy breathable TopTex fleece over Ruebenmiete before nightfall.`)
  }
  if (input.clampCoreTempC > 10) {
    alerts.push(`Elevated clamp core temperature (${input.clampCoreTempC} C): accelerate factory delivery to curb respiration sucrose loss.`)
  }
  if (tare > 12) {
    alerts.push(`High soil tare (${tare}%): schedule Maus cleaner-loader pass before factory dispatch to avoid tare penalties.`)
  }

  const cercosporaActionDue = (input.cercosporaInfectedLeavesPct ?? 0) >= 5
  if (cercosporaActionDue) {
    alerts.push(`Cercospora beticola incidence (${input.cercosporaInfectedLeavesPct}%) >= 5% threshold: trigger curative fungicide check.`)
  }

  const truckCap = Math.max(15, input.truckPayloadTonnes ?? 25)
  const requiredTruckloads = Math.ceil(Math.max(0, input.grossBeetTonnes) / truckCap)

  return {
    cleanBeetTonnes,
    estimatedSugarLossPct,
    recoverableSugarTonnes,
    fleeceCoverRequired,
    cercosporaActionDue,
    requiredTruckloads,
    alerts,
  }
}
