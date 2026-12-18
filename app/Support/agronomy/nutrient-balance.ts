import { canonicalJson, sha256Hex } from '../security/privacy'

/**
 * Farm-Gate Nutrient Balance (`Stoffstrombilanz` / `StoffBilV`) Ledger.
 *
 * Computes annual and 3-year rolling Nitrogen (kg N/ha) and Phosphate
 * (kg P2O5/ha) balances from mineral fertiliser, organic manure/slurry,
 * legume fixation, and harvested crop off-take against the German `StoffBilV`
 * 175 kg N/ha 3-year rolling compliance ceiling.
 */

export interface NutrientBalanceInput {
  farmName: string
  seasonYear: number
  arableHectares: number
  mineralNitrogenKg: number
  organicManureNitrogenKg: number
  legumeFixationNitrogenKg?: number
  harvestNitrogenOfftakeKg: number
  mineralP2o5Kg: number
  organicP2o5Kg: number
  harvestP2o5OfftakeKg: number
  priorTwoYearsNitrogenBalanceKgHa?: readonly number[]
}

export function computeNutrientBalance(input: NutrientBalanceInput, now = new Date()) {
  const ha = Math.max(0.1, input.arableHectares)
  const totalNInputKg = input.mineralNitrogenKg + input.organicManureNitrogenKg + (input.legumeFixationNitrogenKg ?? 0)
  const netNBalanceKg = totalNInputKg - input.harvestNitrogenOfftakeKg
  const nBalanceKgHa = Math.round((netNBalanceKg / ha) * 10) / 10

  const totalPInputKg = input.mineralP2o5Kg + input.organicP2o5Kg
  const netPBalanceKg = totalPInputKg - input.harvestP2o5OfftakeKg
  const p2o5BalanceKgHa = Math.round((netPBalanceKg / ha) * 10) / 10

  const prior = (input.priorTwoYearsNitrogenBalanceKgHa ?? []).slice(0, 2)
  const allYears = [nBalanceKgHa, ...prior]
  const rolling3YearNitrogenKgHa = Math.round((allYears.reduce((a, b) => a + b, 0) / allYears.length) * 10) / 10

  const organicNPerHa = Math.round((input.organicManureNitrogenKg / ha) * 10) / 10
  const organicManureCompliant = organicNPerHa <= 170
  const stoffBilVCompliant = rolling3YearNitrogenKgHa <= 175 && organicManureCompliant

  const advisories: string[] = []
  if (!organicManureCompliant)
    advisories.push(`Organic manure N (${organicNPerHa} kg N/ha) exceeds the EU Nitrates Directive 170 kg N/ha annual limit.`)
  if (rolling3YearNitrogenKgHa > 175)
    advisories.push(`3-year rolling farm-gate N surplus (${rolling3YearNitrogenKgHa} kg N/ha) exceeds the 175 kg N/ha StoffBilV threshold.`)
  if (p2o5BalanceKgHa > 10)
    advisories.push(`Phosphate surplus (${p2o5BalanceKgHa} kg P2O5/ha): switch to targeted variable-rate P2O5 maps on low-index zones only.`)

  const core = {
    standard: 'DE-StoffBilV / EU-Nitrates-91-676',
    farmName: input.farmName,
    seasonYear: input.seasonYear,
    arableHectares: ha,
    nBalanceKgHa,
    rolling3YearNitrogenKgHa,
    organicNPerHa,
    p2o5BalanceKgHa,
    organicManureCompliant,
    stoffBilVCompliant,
    advisories,
    computedAt: now.toISOString(),
  }

  return {
    ...core,
    ledgerSha256: sha256Hex(canonicalJson(core)),
  }
}
