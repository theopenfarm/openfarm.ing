/**
 * Multi-Month Winter Forage Reserve, Dry-Matter (DM) Balance & Feed-Hedge Planner.
 */

export interface ForageBalanceInput {
  livestockUnitsGv: number
  dmDemandKgPerGvPerDay?: number
  daysUntilSpringTurnout: number
  grassSilageTonnesFresh: number
  grassSilageDmPct?: number
  maizeSilageTonnesFresh: number
  maizeSilageDmPct?: number
  hayTonnesFresh: number
  storageLossPct?: number
  marketHayEurPerTonneDm?: number
}

export interface ForageBalanceEvaluation {
  dailyHerdDmDemandKg: number
  totalSeasonDmDemandTonnes: number
  usableDmReserveTonnes: number
  daysOfCover: number
  balanceTonnesDm: number
  status: 'surplus' | 'tight_buffer' | 'deficit_purchase_now'
  estimatedPurchaseCostEur: number
  guidance: string
}

export function evaluateForageBalance(input: ForageBalanceInput): ForageBalanceEvaluation {
  const dmPerGv = input.dmDemandKgPerGvPerDay ?? 14.5
  const grassDmPct = input.grassSilageDmPct ?? 35
  const maizeDmPct = input.maizeSilageDmPct ?? 33
  const storageLossPct = input.storageLossPct ?? 10
  const marketHayEur = input.marketHayEurPerTonneDm ?? 195

  const validInputs = Number.isFinite(input.livestockUnitsGv) && input.livestockUnitsGv > 0
    && Number.isFinite(dmPerGv) && dmPerGv > 0
    && Number.isFinite(input.daysUntilSpringTurnout) && input.daysUntilSpringTurnout >= 1
    && Number.isFinite(input.grassSilageTonnesFresh) && input.grassSilageTonnesFresh >= 0
    && Number.isFinite(grassDmPct) && grassDmPct > 0 && grassDmPct <= 100
    && Number.isFinite(input.maizeSilageTonnesFresh) && input.maizeSilageTonnesFresh >= 0
    && Number.isFinite(maizeDmPct) && maizeDmPct > 0 && maizeDmPct <= 100
    && Number.isFinite(input.hayTonnesFresh) && input.hayTonnesFresh >= 0
    && Number.isFinite(storageLossPct) && storageLossPct >= 0 && storageLossPct <= 50
    && Number.isFinite(marketHayEur) && marketHayEur >= 0

  if (!validInputs) {
    return {
      dailyHerdDmDemandKg: 0,
      totalSeasonDmDemandTonnes: 0,
      usableDmReserveTonnes: 0,
      daysOfCover: 0,
      balanceTonnesDm: 0,
      status: 'deficit_purchase_now',
      estimatedPurchaseCostEur: 0,
      guidance: 'Fail-closed forage balance alert: non-finite or out-of-range livestock, clamp, or dry-matter telemetry.',
    }
  }

  const gv = Math.max(0.5, input.livestockUnitsGv)
  const dailyHerdDmDemandKg = Number((gv * dmPerGv).toFixed(1))
  const seasonDays = Math.max(1, input.daysUntilSpringTurnout)
  const totalSeasonDmDemandTonnes = Number(((dailyHerdDmDemandKg * seasonDays) / 1000).toFixed(1))

  const grassDm = input.grassSilageTonnesFresh * (grassDmPct / 100)
  const maizeDm = input.maizeSilageTonnesFresh * (maizeDmPct / 100)
  const hayDm = input.hayTonnesFresh * 0.86
  const lossFactor = 1 - Math.min(35, storageLossPct) / 100
  const usableDmReserveTonnes = Number(((grassDm + maizeDm + hayDm) * lossFactor).toFixed(1))

  const daysOfCover = Math.floor((usableDmReserveTonnes * 1000) / Math.max(1, dailyHerdDmDemandKg))
  const balanceTonnesDm = Number((usableDmReserveTonnes - totalSeasonDmDemandTonnes).toFixed(1))

  let status: ForageBalanceEvaluation['status'] = 'surplus'
  let guidance = `Forage reserve covers ${daysOfCover} days (+${balanceTonnesDm} t DM buffer past turnout).`
  let estimatedPurchaseCostEur = 0

  if (balanceTonnesDm < 0) {
    status = 'deficit_purchase_now'
    const deficitT = Math.abs(balanceTonnesDm)
    estimatedPurchaseCostEur = Number((deficitT * marketHayEur).toFixed(2))
    guidance = `Projected winter forage deficit of ${deficitT} t DM (${daysOfCover}/${seasonDays} d cover): contract hay/silage early before late-winter price spikes.`
  }
  else if (daysOfCover < seasonDays + 21) {
    status = 'tight_buffer'
    guidance = `Reserve buffer is below 21 safety days (${daysOfCover}/${seasonDays} d): monitor clamp aerobic losses and dry-cow rations.`
  }

  return {
    dailyHerdDmDemandKg,
    totalSeasonDmDemandTonnes,
    usableDmReserveTonnes,
    daysOfCover,
    balanceTonnesDm,
    status,
    estimatedPurchaseCostEur,
    guidance,
  }
}
