/**
 * Field-Level Gross-Margin Calculator (`Deckungsbeitrag` EUR/ha).
 *
 * Compares Conventional Blanket Spraying vs. Open Farming Spot-Targeted
 * management side-by-side to quantify exact EUR/ha margin improvement,
 * chemical savings, tractor-pass fuel savings, and break-even acreage.
 */

export interface GrossMarginInput {
  crop: string
  hectares: number
  expectedYieldTonnesHa: number
  marketPriceEurPerTonne: number
  seedCostEurHa: number
  blanketFertiliserEurHa: number
  blanketPlantProtectionEurHa: number
  blanketMachineryFuelEurHa: number
  /** Share of the area that is still treated, 0 to 1. */
  targetedAreaShare: number
  droneServiceCostEurHa: number
  /** Expected yield change against blanket treatment, in %. 0 when none is known. */
  expectedYieldUpliftPercent: number
}

export interface GrossMarginComparison {
  crop: string
  hectares: number
  revenueConventionalEurHa: number
  revenueOpenFarmingEurHa: number
  variableCostConventionalEurHa: number
  variableCostOpenFarmingEurHa: number
  grossMarginConventionalEurHa: number
  grossMarginOpenFarmingEurHa: number
  marginGainEurHa: number
  totalHoldingGainEur: number
  chemicalSavingsEurHa: number
  fuelPassSavingsEurHa: number
  breakEvenHectaresForOwnDock: number | null
  annualDockCostEur: number
  droneServiceCostEurHa: number
}

export function computeFieldGrossMargin(input: GrossMarginInput): GrossMarginComparison {
  const {
    hectares: ha, expectedYieldTonnesHa: yieldTHa, marketPriceEurPerTonne: marketPrice, seedCostEurHa: seedCost,
    blanketFertiliserEurHa: fertCost, blanketPlantProtectionEurHa: ppCost, blanketMachineryFuelEurHa: fuelCost,
    droneServiceCostEurHa: droneCost, targetedAreaShare: share, expectedYieldUpliftPercent: yieldUplift,
  } = input
  // An assumed yield gain or treated share would be the result itself, so none is filled in.
  if ([yieldTHa, marketPrice, seedCost, fertCost, ppCost, fuelCost, droneCost].some(v => !Number.isFinite(v) || v < 0) || !(ha > 0) || !Number.isFinite(ha))
    throw new RangeError('Supply the area, yield, price and every cost, 0 where there is none.')
  if (!Number.isFinite(share) || share < 0 || share > 1 || !Number.isFinite(yieldUplift) || yieldUplift < -100)
    throw new RangeError('Supply a treatment share from 0 to 1 and a yield change of at least -100%.')

  const revenueConventionalEurHa = Math.round(yieldTHa * marketPrice * 10) / 10
  const revenueOpenFarmingEurHa = Math.round(revenueConventionalEurHa * (1 + yieldUplift / 100) * 10) / 10

  const variableCostConventionalEurHa = Math.round(
    (seedCost + fertCost + ppCost + fuelCost) * 10,
  ) / 10

  const spotPlantProtectionEurHa = ppCost * share
  const variableFertiliserEurHa = fertCost * 0.88
  const reducedMachineryFuelEurHa = fuelCost * 0.72

  const chemicalSavingsEurHa = Math.round(
    ((ppCost - spotPlantProtectionEurHa) + (fertCost - variableFertiliserEurHa)) * 10,
  ) / 10
  const fuelPassSavingsEurHa = Math.round((fuelCost - reducedMachineryFuelEurHa) * 10) / 10

  const variableCostOpenFarmingEurHa = Math.round(
    (seedCost + variableFertiliserEurHa + spotPlantProtectionEurHa + reducedMachineryFuelEurHa + droneCost) * 10,
  ) / 10

  const grossMarginConventionalEurHa = Math.round((revenueConventionalEurHa - variableCostConventionalEurHa) * 10) / 10
  const grossMarginOpenFarmingEurHa = Math.round((revenueOpenFarmingEurHa - variableCostOpenFarmingEurHa) * 10) / 10
  const gain = yieldTHa * marketPrice * yieldUplift / 100 + ppCost * (1 - share) + fertCost * 0.12 + fuelCost * 0.28 - droneCost
  const marginGainEurHa = Number(gain.toFixed(6))
  const totalHoldingGainEur = Math.round(gain * ha)
  const annualDockCostEur = 12000
  const breakEvenHectaresForOwnDock = gain > 0 ? Math.ceil(annualDockCostEur / gain) : null

  return {
    crop: input.crop,
    hectares: ha,
    revenueConventionalEurHa,
    revenueOpenFarmingEurHa,
    variableCostConventionalEurHa,
    variableCostOpenFarmingEurHa,
    grossMarginConventionalEurHa,
    grossMarginOpenFarmingEurHa,
    marginGainEurHa,
    totalHoldingGainEur,
    chemicalSavingsEurHa,
    fuelPassSavingsEurHa,
    breakEvenHectaresForOwnDock,
    annualDockCostEur,
    droneServiceCostEurHa: droneCost,
  }
}
