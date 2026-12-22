/**
 * Multi-Month Winter Forage Reserve, Dry-Matter (DM) Balance & Feed-Hedge Planner.
 */

import { isBelow, roundDown, roundUp } from '../limits'

export interface ForageBalanceInput {
  livestockUnitsGv: number
  dmDemandKgPerGvPerDay: number
  daysUntilSpringTurnout: number
  grassSilageTonnesFresh: number
  grassSilageDmPct: number
  maizeSilageTonnesFresh: number
  maizeSilageDmPct: number
  hayTonnesFresh: number
  storageLossPct: number
  /** Without a price a shortfall is reported, but not what it costs to fill. */
  marketHayEurPerTonneDm?: number
}

export interface ForageBalanceEvaluation {
  dailyHerdDmDemandKg: number
  totalSeasonDmDemandTonnes: number
  usableDmReserveTonnes: number
  daysOfCover: number
  balanceTonnesDm: number
  status: 'surplus' | 'tight_buffer' | 'deficit_purchase_now'
  /** `null` when there is a shortfall and no price for it. */
  estimatedPurchaseCostEur: number | null
  guidance: string
}

export function evaluateForageBalance(input: ForageBalanceInput): ForageBalanceEvaluation {
  const { dmDemandKgPerGvPerDay: dmPerGv, grassSilageDmPct: grassDmPct, maizeSilageDmPct: maizeDmPct, storageLossPct, marketHayEurPerTonneDm: marketHayEur } = input

  const validInputs = Number.isFinite(input.livestockUnitsGv) && input.livestockUnitsGv > 0
    && Number.isFinite(dmPerGv) && dmPerGv > 0
    && Number.isFinite(input.daysUntilSpringTurnout) && input.daysUntilSpringTurnout >= 1
    && Number.isFinite(input.grassSilageTonnesFresh) && input.grassSilageTonnesFresh >= 0
    && Number.isFinite(grassDmPct) && grassDmPct > 0 && grassDmPct <= 100
    && Number.isFinite(input.maizeSilageTonnesFresh) && input.maizeSilageTonnesFresh >= 0
    && Number.isFinite(maizeDmPct) && maizeDmPct > 0 && maizeDmPct <= 100
    && Number.isFinite(input.hayTonnesFresh) && input.hayTonnesFresh >= 0
    && Number.isFinite(storageLossPct) && storageLossPct >= 0 && storageLossPct <= 50
    && (marketHayEur === undefined || (Number.isFinite(marketHayEur) && marketHayEur >= 0))

  if (!validInputs) {
    return {
      dailyHerdDmDemandKg: 0,
      totalSeasonDmDemandTonnes: 0,
      usableDmReserveTonnes: 0,
      daysOfCover: 0,
      balanceTonnesDm: 0,
      status: 'deficit_purchase_now',
      estimatedPurchaseCostEur: null,
      guidance: 'Fail-closed forage balance alert: non-finite or out-of-range livestock, clamp, or dry-matter telemetry.',
    }
  }

  const seasonDays = input.daysUntilSpringTurnout
  const dailyDemandKg = input.livestockUnitsGv * input.dmDemandKgPerGvPerDay
  const seasonDemandT = (dailyDemandKg * seasonDays) / 1000

  const grassDm = input.grassSilageTonnesFresh * (input.grassSilageDmPct / 100)
  const maizeDm = input.maizeSilageTonnesFresh * (input.maizeSilageDmPct / 100)
  // Barn-dry hay is taken as 86 % dry matter.
  const hayDm = input.hayTonnesFresh * 0.86
  const reserveT = (grassDm + maizeDm + hayDm) * (1 - input.storageLossPct / 100)

  const daysOfCover = roundDown((reserveT * 1000) / dailyDemandKg, 0)
  const balanceT = reserveT - seasonDemandT
  const balanceTonnesDm = roundDown(balanceT, 1)

  let status: ForageBalanceEvaluation['status'] = 'surplus'
  let guidance = `Forage reserve covers ${daysOfCover} days (+${balanceTonnesDm} t DM buffer past turnout).`
  let estimatedPurchaseCostEur: number | null = 0

  if (isBelow(reserveT, seasonDemandT)) {
    status = 'deficit_purchase_now'
    const priced = marketHayEur !== undefined
    estimatedPurchaseCostEur = priced ? Number((-balanceT * marketHayEur).toFixed(2)) : null
    guidance = `Projected winter forage deficit of ${roundUp(-balanceT, 1)} t DM (${daysOfCover}/${seasonDays} d cover): contract hay/silage early before late-winter price spikes.${priced ? '' : ' The purchase is not priced: no hay price was given.'}`
  }
  else if (isBelow(reserveT * 1000, dailyDemandKg * (seasonDays + 21))) {
    status = 'tight_buffer'
    guidance = `Reserve buffer is below 21 safety days (${daysOfCover}/${seasonDays} d): monitor clamp aerobic losses and dry-cow rations.`
  }

  return {
    dailyHerdDmDemandKg: Number(dailyDemandKg.toFixed(1)),
    totalSeasonDmDemandTonnes: Number(seasonDemandT.toFixed(1)),
    usableDmReserveTonnes: roundDown(reserveT, 1),
    daysOfCover,
    balanceTonnesDm,
    status,
    estimatedPurchaseCostEur,
    guidance,
  }
}
