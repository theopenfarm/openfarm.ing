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
  const gross = Number(input.grossBeetTonnes)
  const rawTare = Number(input.dirtTarePct)
  const rawSugar = Number(input.sugarContentPct)
  const coreTemp = Number(input.clampCoreTempC)
  const minAir = Number(input.forecastMinAirTempC)
  const days = Number(input.daysInClamp)
  const cerc = input.cercosporaInfectedLeavesPct !== undefined ? Number(input.cercosporaInfectedLeavesPct) : 0
  const rawTruck = input.truckPayloadTonnes !== undefined ? Number(input.truckPayloadTonnes) : 25

  if (
    !Number.isFinite(gross) || gross < 0
    || !Number.isFinite(rawTare) || rawTare < 0
    || !Number.isFinite(rawSugar) || rawSugar < 0 || rawSugar > 30
    || !Number.isFinite(coreTemp) || !Number.isFinite(minAir)
    || !Number.isFinite(days) || days < 0
    || !Number.isFinite(cerc) || cerc < 0
    || !Number.isFinite(rawTruck) || rawTruck <= 0
  ) {
    return {
      cleanBeetTonnes: 0,
      estimatedSugarLossPct: 0,
      recoverableSugarTonnes: 0,
      fleeceCoverRequired: !input.fleeceCoverDeployed,
      cercosporaActionDue: true,
      requiredTruckloads: 0,
      alerts: ['Invalid sugar-beet clamp telemetry: verify probe temperatures, tare/sugar lab readings, and tonnage before factory dispatch.'],
    }
  }

  const tare = Math.max(0, Math.min(35, rawTare))
  const cleanBeetTonnes = Number((gross * (1 - tare / 100)).toFixed(1))

  // Respiration sucrose loss climbs sharply above 8 C (~0.012% abs sugar/day at 5 C, ~0.035%/day at 12 C)
  const dailyLossRate = coreTemp <= 4 ? 0.01 : coreTemp <= 8 ? 0.018 : 0.038
  const estimatedSugarLossPct = Number((dailyLossRate * days).toFixed(2))
  const effectiveSugarPct = Math.max(0, rawSugar - estimatedSugarLossPct)
  const recoverableSugarTonnes = Number((cleanBeetTonnes * (effectiveSugarPct / 100)).toFixed(2))

  const fleeceCoverRequired = minAir <= -2 && !input.fleeceCoverDeployed
  if (fleeceCoverRequired) {
    alerts.push(`Frost forecast (${minAir} C) <= -2 C: deploy breathable TopTex fleece over Ruebenmiete before nightfall.`)
  }
  if (coreTemp > 10) {
    alerts.push(`Elevated clamp core temperature (${coreTemp} C): accelerate factory delivery to curb respiration sucrose loss.`)
  }
  if (tare > 12) {
    alerts.push(`High soil tare (${tare}%): schedule Maus cleaner-loader pass before factory dispatch to avoid tare penalties.`)
  }

  const cercosporaActionDue = cerc >= 5
  if (cercosporaActionDue) {
    alerts.push(`Cercospora beticola incidence (${cerc}%) >= 5% threshold: trigger curative fungicide check.`)
  }

  const truckCap = Math.max(15, rawTruck)
  const requiredTruckloads = Math.ceil(gross / truckCap)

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
