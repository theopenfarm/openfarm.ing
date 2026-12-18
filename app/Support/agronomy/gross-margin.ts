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
  targetedAreaShare?: number
  droneServiceCostEurHa?: number
  expectedYieldUpliftPercent?: number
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
  breakEvenHectaresForOwnDock: number
}

export function computeFieldGrossMargin(input: GrossMarginInput): GrossMarginComparison {
  const ha = Math.max(0.1, input.hectares)
  const share = Math.max(0.05, Math.min(0.95, input.targetedAreaShare ?? 0.25))
  const droneCost = Math.max(0, input.droneServiceCostEurHa ?? 28)
  const yieldUplift = Math.max(0, Math.min(15, input.expectedYieldUpliftPercent ?? 2.5))

  const revenueConventionalEurHa = Math.round(input.expectedYieldTonnesHa * input.marketPriceEurPerTonne * 10) / 10
  const revenueOpenFarmingEurHa = Math.round(revenueConventionalEurHa * (1 + yieldUplift / 100) * 10) / 10

  const variableCostConventionalEurHa = Math.round(
    (input.seedCostEurHa + input.blanketFertiliserEurHa + input.blanketPlantProtectionEurHa + input.blanketMachineryFuelEurHa) * 10,
  ) / 10

  const spotPlantProtectionEurHa = input.blanketPlantProtectionEurHa * share
  const variableFertiliserEurHa = input.blanketFertiliserEurHa * 0.88
  const reducedMachineryFuelEurHa = input.blanketMachineryFuelEurHa * 0.72

  const chemicalSavingsEurHa = Math.round(
    ((input.blanketPlantProtectionEurHa - spotPlantProtectionEurHa) + (input.blanketFertiliserEurHa - variableFertiliserEurHa)) * 10,
  ) / 10
  const fuelPassSavingsEurHa = Math.round((input.blanketMachineryFuelEurHa - reducedMachineryFuelEurHa) * 10) / 10

  const variableCostOpenFarmingEurHa = Math.round(
    (input.seedCostEurHa + variableFertiliserEurHa + spotPlantProtectionEurHa + reducedMachineryFuelEurHa + droneCost) * 10,
  ) / 10

  const grossMarginConventionalEurHa = Math.round((revenueConventionalEurHa - variableCostConventionalEurHa) * 10) / 10
  const grossMarginOpenFarmingEurHa = Math.round((revenueOpenFarmingEurHa - variableCostOpenFarmingEurHa) * 10) / 10
  const marginGainEurHa = Math.round((grossMarginOpenFarmingEurHa - grossMarginConventionalEurHa) * 10) / 10
  const totalHoldingGainEur = Math.round(marginGainEurHa * ha)

  // Annualised cost of an autonomous dock + aircraft (~EUR 12,000/yr) divided by per-ha net gain.
  const breakEvenHectaresForOwnDock = marginGainEurHa > 1
    ? Math.ceil(12_000 / marginGainEurHa)
    : 999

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
  }
}
