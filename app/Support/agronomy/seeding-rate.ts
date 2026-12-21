/**
 * Variable-Rate Seeding & Thousand-Grain Weight (TKG) Emergence Planner.
 *
 * Standard agronomy formula, shared with the seed passport's pure live seed
 * rate so the two never disagree on the same lot:
 *   seedsPerM2   = targetPlantsM2 / (germination * purity * (1 - emergenceLoss))
 *   seedRateKgHa = seedsPerM2 * tkwGrams / 100
 */

export interface SeedRateFactors {
  targetPlantsPerM2: number
  thousandGrainWeightG: number
  germinationPct: number
  /** Share of the lot that is the named seed, per cent. 100 when the lot is clean. */
  purityPct?: number
  /** Germinated seeds that never establish in the field, per cent. */
  fieldEmergenceLossPct?: number
}

/**
 * Seeds to sow per square metre and the kilograms per hectare that comes to.
 * The surviving share is floored at 10 per cent, so a lot so poor it would
 * call for more than ten times the target is capped there rather than asked
 * for without limit; the callers flag such a lot before anyone sows it.
 */
export function seedRate(factors: SeedRateFactors): { seedsPerM2: number, kgPerHa: number } {
  const survival = (factors.germinationPct / 100)
    * ((factors.purityPct ?? 100) / 100)
    * (1 - (factors.fieldEmergenceLossPct ?? 0) / 100)
  const seedsPerM2 = factors.targetPlantsPerM2 / Math.max(0.1, survival)
  return { seedsPerM2, kgPerHa: (seedsPerM2 * factors.thousandGrainWeightG) / 100 }
}

export interface SeedingRateInput {
  crop: string
  fieldHectares: number
  targetPlantsPerM2: number
  thousandGrainWeightG: number
  germinationPercent?: number
  /** Seed-lot purity from the bag label, per cent. Taken as 100 when not given. */
  purityPercent?: number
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

function finiteOr(v: unknown, fallback: number): number {
  const n = Number(v)
  return Number.isFinite(n) ? n : fallback
}

export function computeVariableSeedingPlan(input: SeedingRateInput): SeedingRatePlan {
  const ha = Math.max(0.1, finiteOr(input.fieldHectares, 1))
  const targetPlants = Math.max(5, finiteOr(input.targetPlantsPerM2, 300))
  const tkg = Math.max(1, finiteOr(input.thousandGrainWeightG, 45))
  const germ = Math.max(50, Math.min(100, finiteOr(input.germinationPercent ?? 94, 94)))
  const loss = Math.max(0, Math.min(40, finiteOr(input.fieldEmergenceLossPercent ?? 10, 10)))
  const priceKg = Math.max(0, finiteOr(input.seedPriceEurPerKg ?? 0.92, 0.92))
  const bagKg = Math.max(5, finiteOr(input.bagSizeKg ?? 50, 50))

  const purity = Math.max(50, Math.min(100, finiteOr(input.purityPercent ?? 100, 100)))

  const base = seedRate({ targetPlantsPerM2: targetPlants, thousandGrainWeightG: tkg, germinationPct: germ, purityPct: purity, fieldEmergenceLossPct: loss })
  const baseSeedsPerM2 = Math.round(base.seedsPerM2)
  const baseSeedRateKgHa = Number(base.kgPerHa.toFixed(1))

  const defaultZones = [
    { zoneName: 'High-vigor loam', sharePct: 50, rateMultiplier: 0.95 },
    { zoneName: 'Standard soil', sharePct: 30, rateMultiplier: 1.0 },
    { zoneName: 'Shallow gravel crest', sharePct: 20, rateMultiplier: 1.15 },
  ]
  const sanitizedZones = Array.isArray(input.zoneMultipliers)
    ? input.zoneMultipliers
        .filter((z): z is { zoneName: string, sharePct: number, rateMultiplier: number } => Boolean(z && typeof z === 'object'))
        .map((z, idx) => ({
          zoneName: typeof z.zoneName === 'string' && z.zoneName.trim() ? z.zoneName.trim().slice(0, 80) : `Zone ${idx + 1}`,
          sharePct: Math.max(0, finiteOr(z.sharePct, 0)),
          rateMultiplier: Math.max(0.6, Math.min(1.5, finiteOr(z.rateMultiplier, 1.0))),
        }))
        .filter(z => z.sharePct > 0)
    : []

  const rawZones = sanitizedZones.length > 0 ? sanitizedZones : defaultZones

  const shareTotal = rawZones.reduce((s, z) => s + z.sharePct, 0) || 100
  const zones = rawZones.map((z) => {
    const zHa = Number((ha * (z.sharePct / shareTotal)).toFixed(2))
    const zRate = Number((baseSeedRateKgHa * z.rateMultiplier).toFixed(1))
    return {
      zoneName: z.zoneName,
      hectares: zHa,
      seedRateKgHa: zRate,
      zoneSeedKg: Number((zHa * zRate).toFixed(1)),
    }
  })

  const totalSeedKg = Number(zones.reduce((s, z) => s + z.zoneSeedKg, 0).toFixed(1))
  const bagsRequired = Math.ceil(totalSeedKg / bagKg)
  const estimatedSeedCostEur = Number((totalSeedKg * priceKg).toFixed(2))

  return {
    crop: typeof input.crop === 'string' && input.crop.trim() ? input.crop.trim().slice(0, 80) : 'Crop',
    baseSeedRateKgHa,
    baseSeedsPerM2,
    totalSeedKg,
    bagsRequired,
    estimatedSeedCostEur,
    zones,
  }
}
