/**
 * Direct-Marketing CSA (SoLaWi / Gemuesekiste) Box Allocation & Cold-Pack Logistics.
 */

export interface CsaFarmBoxInput {
  smallBoxSubscribers: number
  familyBoxSubscribers: number
  smallBoxWeightKg?: number
  familyBoxWeightKg?: number
  availableHarvestKg: number
  smallBoxPriceEur: number
  familyBoxPriceEur: number
  packagingAndDeliveryCostPerBoxEur: number
  routeDurationHours: number
  coldPackAutonomyHours: number
}

export interface CsaFarmBoxEvaluation {
  totalBoxes: number
  requiredHarvestKg: number
  harvestSurplusKg: number
  shortfallDetected: boolean
  coldChainSafe: boolean
  grossWeeklyRevenueEur: number
  netWeeklyContributionEur: number
  marginPerBoxEur: number
  advisories: string[]
}

export function evaluateCsaFarmBox(input: CsaFarmBoxInput): CsaFarmBoxEvaluation {
  const smallN = Math.max(0, Math.round(input.smallBoxSubscribers))
  const familyN = Math.max(0, Math.round(input.familyBoxSubscribers))
  const totalBoxes = smallN + familyN
  const requiredHarvestKg = Number((smallN * (input.smallBoxWeightKg ?? 4.5) + familyN * (input.familyBoxWeightKg ?? 8.0)).toFixed(1))
  const harvestSurplusKg = Number((input.availableHarvestKg - requiredHarvestKg).toFixed(1))
  const shortfallDetected = harvestSurplusKg < 0
  const coldChainSafe = input.coldPackAutonomyHours >= input.routeDurationHours + 1.0

  const grossWeeklyRevenueEur = Number((smallN * input.smallBoxPriceEur + familyN * input.familyBoxPriceEur).toFixed(2))
  const logisticsCost = totalBoxes * Math.max(0, input.packagingAndDeliveryCostPerBoxEur)
  const netWeeklyContributionEur = Number((grossWeeklyRevenueEur - logisticsCost).toFixed(2))
  const marginPerBoxEur = totalBoxes > 0 ? Number((netWeeklyContributionEur / totalBoxes).toFixed(2)) : 0

  const advisories: string[] = []
  if (shortfallDetected) {
    advisories.push(`Weekly harvest shortfall of ${Math.abs(harvestSurplusKg)} kg: substitute regional partner produce or scale box weight by ${Math.round((Math.abs(harvestSurplusKg) / Math.max(1, requiredHarvestKg)) * 100)}%.`)
  }
  if (!coldChainSafe) {
    advisories.push(`Delivery route (${input.routeDurationHours} h) approaches cold-pack limit (${input.coldPackAutonomyHours} h): split van route or add phase-change gel packs.`)
  }

  return {
    totalBoxes,
    requiredHarvestKg,
    harvestSurplusKg,
    shortfallDetected,
    coldChainSafe,
    grossWeeklyRevenueEur,
    netWeeklyContributionEur,
    marginPerBoxEur,
    advisories,
  }
}
