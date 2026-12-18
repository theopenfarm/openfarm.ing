/**
 * Agri-PV (DIN SPEC 91434) & Farm Energy Microgrid Arbitrage Engine.
 *
 * Balances rooftop/Agri-PV generation, biogas CHP, cold-storage compressors,
 * drone/tractor charging, German Leistungspreis peak-shaving caps, and EEG §51
 * negative-price hours on EPEX Spot.
 */

export interface MicrogridAgriPvInput {
  agriPvCategory: 'cat1_elevated' | 'cat2_inter_row'
  totalParcelHa: number
  pvFootprintLossHa: number
  referenceCropYieldPct: number
  solarGenerationKw: number
  biogasChpKw: number
  farmLoadKw: number
  batterySocPct: number
  batteryMaxChargeKw: number
  batteryMaxDischargeKw: number
  gridPeakCapKw: number
  epexSpotEurPerMwh: number
  coldStorePreCoolHeadroomKw?: number
}

export interface MicrogridAgriPvEvaluation {
  dinSpec91434Compliant: boolean
  landLossPct: number
  maxAllowedLandLossPct: number
  netGridKw: number
  peakShavingTriggered: boolean
  negativePriceArbitrageActive: boolean
  dispatchAction: 'export_grid' | 'charge_battery_and_precool' | 'discharge_battery_peak_shave' | 'curtail_or_divert_eeg51' | 'balanced'
  batterySetPointKw: number
  coldStoreBoostKw: number
  selfConsumptionPct: number
  advisories: string[]
}

export function evaluateMicrogridAgriPv(input: MicrogridAgriPvInput): MicrogridAgriPvEvaluation {
  const advisories: string[] = []
  const maxAllowedLandLossPct = input.agriPvCategory === 'cat1_elevated' ? 10 : 15
  const landLossPct = Number(((Math.max(0, input.pvFootprintLossHa) / Math.max(0.01, input.totalParcelHa)) * 100).toFixed(2))
  const dinSpec91434Compliant = landLossPct <= maxAllowedLandLossPct && input.referenceCropYieldPct >= 66

  if (!dinSpec91434Compliant) {
    advisories.push(`DIN SPEC 91434 Agri-PV non-compliance: land loss ${landLossPct}% (max ${maxAllowedLandLossPct}%) and crop yield ${input.referenceCropYieldPct}% (min 66% of reference).`)
  }

  const totalGenKw = Math.max(0, input.solarGenerationKw) + Math.max(0, input.biogasChpKw)
  const loadKw = Math.max(0, input.farmLoadKw)
  const rawNetKw = Number((loadKw - totalGenKw).toFixed(2)) // positive = importing from grid, negative = surplus
  const selfConsumptionPct = totalGenKw > 0
    ? Number((Math.min(1, loadKw / totalGenKw) * 100).toFixed(1))
    : 100

  let batterySetPointKw = 0 // + charge, - discharge
  let coldStoreBoostKw = 0
  let peakShavingTriggered = false
  let negativePriceArbitrageActive = false
  let dispatchAction: MicrogridAgriPvEvaluation['dispatchAction'] = 'balanced'

  if (input.epexSpotEurPerMwh <= 0 && rawNetKw < 0) {
    negativePriceArbitrageActive = true
    const surplus = Math.abs(rawNetKw)
    batterySetPointKw = input.batterySocPct < 95 ? Number(Math.min(surplus, input.batteryMaxChargeKw).toFixed(2)) : 0
    const remainingSurplus = Math.max(0, surplus - batterySetPointKw)
    coldStoreBoostKw = Number(Math.min(remainingSurplus, input.coldStorePreCoolHeadroomKw ?? 0).toFixed(2))
    dispatchAction = remainingSurplus > coldStoreBoostKw ? 'curtail_or_divert_eeg51' : 'charge_battery_and_precool'
    advisories.push(`EPEX Spot <= 0 EUR/MWh (${input.epexSpotEurPerMwh} EUR/MWh): EEG §51 zero-remuneration window active; divert surplus into battery/cold-store thermal mass.`)
  }
  else if (rawNetKw > input.gridPeakCapKw) {
    peakShavingTriggered = true
    const excessImport = rawNetKw - input.gridPeakCapKw
    batterySetPointKw = input.batterySocPct > 15
      ? -Number(Math.min(excessImport, input.batteryMaxDischargeKw).toFixed(2))
      : 0
    dispatchAction = 'discharge_battery_peak_shave'
    advisories.push(`Grid import (${rawNetKw} kW) exceeds Leistungspreis peak cap (${input.gridPeakCapKw} kW): discharging battery by ${Math.abs(batterySetPointKw)} kW.`)
  }
  else if (rawNetKw < -1) {
    const surplus = Math.abs(rawNetKw)
    if (input.batterySocPct < 90 && input.epexSpotEurPerMwh < 80) {
      batterySetPointKw = Number(Math.min(surplus, input.batteryMaxChargeKw).toFixed(2))
      dispatchAction = 'charge_battery_and_precool'
    }
    else {
      dispatchAction = 'export_grid'
    }
  }

  const netGridKw = Number((rawNetKw + batterySetPointKw + coldStoreBoostKw).toFixed(2))

  return {
    dinSpec91434Compliant,
    landLossPct,
    maxAllowedLandLossPct,
    netGridKw,
    peakShavingTriggered,
    negativePriceArbitrageActive,
    dispatchAction,
    batterySetPointKw,
    coldStoreBoostKw,
    selfConsumptionPct,
    advisories,
  }
}
