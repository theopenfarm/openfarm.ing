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
  const num = (v: unknown, fb = 0) => {
    const n = Number(v)
    return Number.isFinite(n) ? n : fb
  }
  const smallN = Math.max(0, Math.round(num(input.smallBoxSubscribers, 0)))
  const familyN = Math.max(0, Math.round(num(input.familyBoxSubscribers, 0)))
  const smallWt = Math.max(0.1, num(input.smallBoxWeightKg ?? 4.5, 4.5))
  const familyWt = Math.max(0.1, num(input.familyBoxWeightKg ?? 8.0, 8.0))
  const availKg = Math.max(0, num(input.availableHarvestKg, 0))
  const smallPrice = Math.max(0, num(input.smallBoxPriceEur, 0))
  const familyPrice = Math.max(0, num(input.familyBoxPriceEur, 0))
  const routeH = Math.max(0, num(input.routeDurationHours, 0))
  const autonomyH = Math.max(0, num(input.coldPackAutonomyHours, 0))

  const totalBoxes = smallN + familyN
  const requiredHarvestKg = Number((smallN * smallWt + familyN * familyWt).toFixed(1))
  const harvestSurplusKg = Number((availKg - requiredHarvestKg).toFixed(1))
  const shortfallDetected = harvestSurplusKg < 0
  const coldChainSafe = Number.isFinite(Number(input.coldPackAutonomyHours))
    && Number.isFinite(Number(input.routeDurationHours))
    && autonomyH >= routeH + 1.0

  const grossWeeklyRevenueEur = Number((smallN * smallPrice + familyN * familyPrice).toFixed(2))
  const logisticsCost = totalBoxes * Math.max(0, num(input.packagingAndDeliveryCostPerBoxEur, 0))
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
