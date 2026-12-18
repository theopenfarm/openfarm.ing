/**
 * Variable-Rate Seeding & Thousand-Grain Weight (TKG) Emergence Planner.
 *
 * Standard agronomy formula:
 *   seedRateKgHa = (targetPlantsM2 * tkgGrams) / (germinationPct * (1 - emergenceLossPct / 100))
 */

export interface SeedingRateInput {
  crop: string
  fieldHectares: number
  targetPlantsPerM2: number
  thousandGrainWeightG: number
  germinationPercent?: number
  fieldEmergenceLossPercent?: number
  seedPriceEurPerKg?: number
  bagSizeKg?: number
  zoneMultipliers?: Array<{ zoneName: string, sharePct: number, rateMultiplier: number }>
}

export interface SeedingRatePlan {
  crop: string
  baseSeedRateKgHa: number
  baseSeedsPerM2: number
  totalSeedKg: number
  bagsRequired: number
  estimatedSeedCostEur: number
  zones: Array<{
    zoneName: string
    hectares: number
    seedRateKgHa: number
    zoneSeedKg: number
  }>
}

export function computeVariableSeedingPlan(input: SeedingRateInput): SeedingRatePlan {
  const ha = Math.max(0.1, Number(input.fieldHectares))
  const targetPlants = Math.max(5, Number(input.targetPlantsPerM2))
  const tkg = Math.max(1, Number(input.thousandGrainWeightG))
  const germ = Math.max(50, Math.min(100, Number(input.germinationPercent ?? 94)))
  const loss = Math.max(0, Math.min(40, Number(input.fieldEmergenceLossPercent ?? 10)))
  const priceKg = Math.max(0, Number(input.seedPriceEurPerKg ?? 0.92))
  const bagKg = Math.max(5, Number(input.bagSizeKg ?? 50))

  const effectiveSurvival = (germ / 100) * (1 - loss / 100)
  const baseSeedsPerM2 = Math.round(targetPlants / Math.max(0.2, effectiveSurvival))
  const baseSeedRateKgHa = Number(((baseSeedsPerM2 * tkg) / 100).toFixed(1))

  const rawZones = input.zoneMultipliers && input.zoneMultipliers.length > 0
    ? input.zoneMultipliers
    : [
        { zoneName: 'High-vigor loam', sharePct: 50, rateMultiplier: 0.95 },
        { zoneName: 'Standard soil', sharePct: 30, rateMultiplier: 1.0 },
        { zoneName: 'Shallow gravel crest', sharePct: 20, rateMultiplier: 1.15 },
      ]

  const shareTotal = rawZones.reduce((s, z) => s + Math.max(0, z.sharePct), 0) || 100
  const zones = rawZones.map((z) => {
    const zHa = Number((ha * (Math.max(0, z.sharePct) / shareTotal)).toFixed(2))
    const zRate = Number((baseSeedRateKgHa * Math.max(0.6, Math.min(1.5, z.rateMultiplier))).toFixed(1))
    return {
      zoneName: z.zoneName.trim().slice(0, 80),
      hectares: zHa,
      seedRateKgHa: zRate,
      zoneSeedKg: Number((zHa * zRate).toFixed(1)),
    }
  })

  const totalSeedKg = Number(zones.reduce((s, z) => s + z.zoneSeedKg, 0).toFixed(1))
  const bagsRequired = Math.ceil(totalSeedKg / bagKg)
  const estimatedSeedCostEur = Number((totalSeedKg * priceKg).toFixed(2))

  return {
    crop: input.crop.trim().slice(0, 80),
    baseSeedRateKgHa,
    baseSeedsPerM2,
    totalSeedKg,
    bagsRequired,
    estimatedSeedCostEur,
    zones,
  }
}
