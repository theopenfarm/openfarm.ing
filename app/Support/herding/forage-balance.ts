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
  const gv = Math.max(0.5, input.livestockUnitsGv)
  const dmPerGv = input.dmDemandKgPerGvPerDay ?? 14.5
  const dailyHerdDmDemandKg = Number((gv * dmPerGv).toFixed(1))
  const seasonDays = Math.max(1, input.daysUntilSpringTurnout)
  const totalSeasonDmDemandTonnes = Number(((dailyHerdDmDemandKg * seasonDays) / 1000).toFixed(1))

  const grassDm = Math.max(0, input.grassSilageTonnesFresh) * ((input.grassSilageDmPct ?? 35) / 100)
  const maizeDm = Math.max(0, input.maizeSilageTonnesFresh) * ((input.maizeSilageDmPct ?? 33) / 100)
  const hayDm = Math.max(0, input.hayTonnesFresh) * 0.86
  const lossFactor = 1 - Math.max(0, Math.min(35, input.storageLossPct ?? 10)) / 100
  const usableDmReserveTonnes = Number(((grassDm + maizeDm + hayDm) * lossFactor).toFixed(1))

  const daysOfCover = Math.floor((usableDmReserveTonnes * 1000) / Math.max(1, dailyHerdDmDemandKg))
  const balanceTonnesDm = Number((usableDmReserveTonnes - totalSeasonDmDemandTonnes).toFixed(1))

  let status: ForageBalanceEvaluation['status'] = 'surplus'
  let guidance = `Forage reserve covers ${daysOfCover} days (+${balanceTonnesDm} t DM buffer past turnout).`
  let estimatedPurchaseCostEur = 0

  if (balanceTonnesDm < 0) {
    status = 'deficit_purchase_now'
    const deficitT = Math.abs(balanceTonnesDm)
    estimatedPurchaseCostEur = Number((deficitT * (input.marketHayEurPerTonneDm ?? 195)).toFixed(2))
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
