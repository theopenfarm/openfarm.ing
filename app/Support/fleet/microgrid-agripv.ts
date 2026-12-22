/**
 * Agri-PV (DIN SPEC 91434) & Farm Energy Microgrid Arbitrage Engine.
 *
 * Balances rooftop/Agri-PV generation, biogas CHP, cold-storage compressors,
 * drone/tractor charging, German Leistungspreis peak-shaving caps, and EEG §51
 * negative-price hours on EPEX Spot.
 */

import { isAbove, roundUp } from '../limits'

export const AGRI_PV_CATEGORIES = ['cat1_elevated', 'cat2_inter_row'] as const

export interface MicrogridAgriPvInput {
  agriPvCategory: typeof AGRI_PV_CATEGORIES[number]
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
  /** Without it, no surplus is planned into a cold store. */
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
  const preCoolHeadroom = input.coldStorePreCoolHeadroomKw ?? 0
  const validInputs = AGRI_PV_CATEGORIES.includes(input.agriPvCategory)
    && Number.isFinite(input.totalParcelHa) && input.totalParcelHa > 0
    && Number.isFinite(input.pvFootprintLossHa) && input.pvFootprintLossHa >= 0
    && Number.isFinite(input.referenceCropYieldPct) && input.referenceCropYieldPct >= 0
    && Number.isFinite(input.solarGenerationKw) && input.solarGenerationKw >= 0
    && Number.isFinite(input.biogasChpKw) && input.biogasChpKw >= 0
    && Number.isFinite(input.farmLoadKw) && input.farmLoadKw >= 0
    && Number.isFinite(input.batterySocPct) && input.batterySocPct >= 0 && input.batterySocPct <= 100
    && Number.isFinite(input.batteryMaxChargeKw) && input.batteryMaxChargeKw >= 0
    && Number.isFinite(input.batteryMaxDischargeKw) && input.batteryMaxDischargeKw >= 0
    && Number.isFinite(input.gridPeakCapKw) && input.gridPeakCapKw >= 0
    && Number.isFinite(input.epexSpotEurPerMwh)
    && Number.isFinite(preCoolHeadroom) && preCoolHeadroom >= 0

  if (!validInputs) {
    return {
      dinSpec91434Compliant: false,
      landLossPct: 100,
      maxAllowedLandLossPct: 10,
      netGridKw: 0,
      peakShavingTriggered: false,
      negativePriceArbitrageActive: false,
      dispatchAction: 'curtail_or_divert_eeg51',
      batterySetPointKw: 0,
      coldStoreBoostKw: 0,
      selfConsumptionPct: 0,
      advisories: ['Fail-closed microgrid guard: invalid Agri-PV category or non-finite/negative power, area, or SoC telemetry.'],
    }
  }

  const maxAllowedLandLossPct = input.agriPvCategory === 'cat1_elevated' ? 10 : 15
  const rawLandLossPct = (input.pvFootprintLossHa / input.totalParcelHa) * 100
  const landLossPct = roundUp(rawLandLossPct, 2)
  const dinSpec91434Compliant = !isAbove(rawLandLossPct, maxAllowedLandLossPct) && input.referenceCropYieldPct >= 66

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
    coldStoreBoostKw = Number(Math.min(remainingSurplus, preCoolHeadroom).toFixed(2))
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
