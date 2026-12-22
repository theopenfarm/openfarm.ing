/**
 * Direct-Marketing CSA (SoLaWi / Gemuesekiste) Box Allocation & Cold-Pack Logistics.
 */

import { AssessmentRefusal } from '../assessment-refusal'

export interface CsaFarmBoxInput {
  smallBoxSubscribers: number
  familyBoxSubscribers: number
  smallBoxWeightKg: number
  familyBoxWeightKg: number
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
  // A weight, price or cost that cannot be read has no stand-in: 0 would make the week look better.
  const figures = [
    input.smallBoxSubscribers,
    input.familyBoxSubscribers,
    input.smallBoxWeightKg,
    input.familyBoxWeightKg,
    input.availableHarvestKg,
    input.smallBoxPriceEur,
    input.familyBoxPriceEur,
    input.packagingAndDeliveryCostPerBoxEur,
    input.routeDurationHours,
    input.coldPackAutonomyHours,
  ]
  if (!figures.every(v => typeof v === 'number' && Number.isFinite(v) && v >= 0) || input.smallBoxWeightKg <= 0 || input.familyBoxWeightKg <= 0)
    throw new AssessmentRefusal('Farm-box figures must be numbers of 0 or more, and both box weights above 0.')

  const smallN = Math.round(input.smallBoxSubscribers)
  const familyN = Math.round(input.familyBoxSubscribers)
  const routeH = input.routeDurationHours
  const autonomyH = input.coldPackAutonomyHours

  const totalBoxes = smallN + familyN
  const required = smallN * input.smallBoxWeightKg + familyN * input.familyBoxWeightKg
  const requiredHarvestKg = Number(required.toFixed(1))
  const harvestSurplusKg = Number((input.availableHarvestKg - required).toFixed(1))
  const shortfallDetected = input.availableHarvestKg < required
  const coldChainSafe = autonomyH >= routeH + 1.0

  const grossWeeklyRevenueEur = Number((smallN * input.smallBoxPriceEur + familyN * input.familyBoxPriceEur).toFixed(2))
  const logisticsCost = totalBoxes * input.packagingAndDeliveryCostPerBoxEur
  const netWeeklyContributionEur = Number((grossWeeklyRevenueEur - logisticsCost).toFixed(2))
  const marginPerBoxEur = totalBoxes > 0 ? Number((netWeeklyContributionEur / totalBoxes).toFixed(2)) : 0

  const advisories: string[] = []
  if (shortfallDetected) {
    advisories.push(`Weekly harvest shortfall of ${Math.abs(harvestSurplusKg)} kg: substitute regional partner produce or scale box weight by ${Math.round((Math.abs(harvestSurplusKg) / Math.max(1, requiredHarvestKg)) * 100)}%.`)
  }
  if (!coldChainSafe) {
    advisories.push(`Delivery route (${routeH} h) approaches cold-pack limit (${autonomyH} h): split van route or add phase-change gel packs.`)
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
