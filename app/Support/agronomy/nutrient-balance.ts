import { canonicalJson, sha256Hex } from '../security/privacy'

/**
 * Farm-gate nutrient balance (Stoffstrombilanz).
 *
 * Computes the year's nitrogen (kg N/ha) and phosphate (kg P2O5/ha) balance from mineral
 * fertiliser, organic manure, legume fixation and harvest off-take, and checks the
 * 170 kg organic N/ha ceiling of the Nitrates Directive (DueV sec. 6(4)).
 *
 * The Stoffstrombilanzverordnung (StoffBilV) that once limited this balance to 175 kg N/ha
 * over three years was repealed with effect from 8 July 2025 (regulation of 2 July 2025,
 * BGBl. 2025 I Nr. 155; checked 2026-12-22 on recht.bund.de and gesetze-im-internet.de).
 * The balance is still useful to manage by, but it certifies nothing.
 */

export interface NutrientBalanceInput {
  farmName: string
  seasonYear: number
  arableHectares: number
  mineralNitrogenKg: number
  organicManureNitrogenKg: number
  legumeFixationNitrogenKg: number
  harvestNitrogenOfftakeKg: number
  mineralP2o5Kg: number
  organicP2o5Kg: number
  harvestP2o5OfftakeKg: number
  /** Balances of the two years before, newest first. A three-year average needs both. */
  priorTwoYearsNitrogenBalanceKgHa?: readonly number[]
}

const ORGANIC_N_CEILING_KG_HA = 170
/** What the repealed StoffBilV allowed, kept as a yardstick for the surplus. */
const FORMER_SURPLUS_CEILING_KG_HA = 175

const oneDecimal = (value: number) => Math.round(value * 10) / 10

export function computeNutrientBalance(input: NutrientBalanceInput, now = new Date()) {
  const ha = input.arableHectares
  const flows = [
    input.mineralNitrogenKg, input.organicManureNitrogenKg, input.legumeFixationNitrogenKg, input.harvestNitrogenOfftakeKg,
    input.mineralP2o5Kg, input.organicP2o5Kg, input.harvestP2o5OfftakeKg,
  ]
  const prior = input.priorTwoYearsNitrogenBalanceKgHa ?? []
  if (!(ha > 0) || flows.some(kg => !Number.isFinite(kg) || kg < 0) || prior.length > 2 || prior.some(kg => !Number.isFinite(kg)))
    throw new RangeError('A nutrient balance needs an area and every nutrient flow, 0 where there was none.')

  const nitrogen = (input.mineralNitrogenKg + input.organicManureNitrogenKg + input.legumeFixationNitrogenKg - input.harvestNitrogenOfftakeKg) / ha
  const phosphate = (input.mineralP2o5Kg + input.organicP2o5Kg - input.harvestP2o5OfftakeKg) / ha
  const organicN = input.organicManureNitrogenKg / ha
  const threeYear = prior.length === 2 ? (nitrogen + prior[0]! + prior[1]!) / 3 : null
  const organicManureCompliant = organicN <= ORGANIC_N_CEILING_KG_HA

  const advisories: string[] = []
  if (!organicManureCompliant)
    advisories.push(`Organic manure N (${organicN.toFixed(1)} kg N/ha) exceeds the EU Nitrates Directive 170 kg N/ha annual limit.`)
  if (threeYear === null)
    advisories.push(`No three-year average: it needs the balances of the two years before, ${prior.length} given.`)
  else if (threeYear > FORMER_SURPLUS_CEILING_KG_HA)
    advisories.push(`Three-year average surplus of ${threeYear.toFixed(1)} kg N/ha is above ${FORMER_SURPLUS_CEILING_KG_HA} kg N/ha, the ceiling of the StoffBilV until its repeal in July 2025. Not a legal limit any more, but a sign of surplus.`)
  if (phosphate > 10)
    advisories.push(`Phosphate surplus (${phosphate.toFixed(1)} kg P2O5/ha): switch to targeted variable-rate P2O5 maps on low-index zones only.`)

  const core = {
    standard: 'EU-Nitrates-91-676 / DE-DueV-6-4',
    farmName: input.farmName,
    seasonYear: input.seasonYear,
    arableHectares: ha,
    nBalanceKgHa: oneDecimal(nitrogen),
    threeYearNitrogenBalanceKgHa: threeYear === null ? null : oneDecimal(threeYear),
    organicNPerHa: oneDecimal(organicN),
    p2o5BalanceKgHa: oneDecimal(phosphate),
    organicManureCompliant,
    advisories,
    computedAt: now.toISOString(),
  }

  return {
    ...core,
    ledgerSha256: sha256Hex(canonicalJson(core)),
  }
}
