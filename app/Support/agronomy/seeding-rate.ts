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
  germinationPercent: number
  /** Seed-lot purity from the bag label, per cent. */
  purityPercent: number
  fieldEmergenceLossPercent: number
  seedPriceEurPerKg?: number
  bagSizeKg?: number
  /** Shares of the field that together make 100 %. Without zones the whole field gets the base rate. */
  zoneMultipliers?: Array<{ zoneName?: string, sharePct: number, rateMultiplier: number }>
}

export interface SeedingRatePlan {
  crop: string
  baseSeedRateKgHa: number
  baseSeedsPerM2: number
  totalSeedKg: number
  /** Null without a bag size. */
  bagsRequired: number | null
  /** Null without a seed price. */
  estimatedSeedCostEur: number | null
  zones: Array<{
    zoneName: string
    hectares: number
    seedRateKgHa: number
    zoneSeedKg: number
  }>
}

function inRange(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && value >= min && value <= max
}

export function computeVariableSeedingPlan(input: SeedingRateInput): SeedingRatePlan {
  const {
    crop, fieldHectares, targetPlantsPerM2, thousandGrainWeightG, seedPriceEurPerKg, bagSizeKg,
    germinationPercent: germinationPct, purityPercent: purityPct, fieldEmergenceLossPercent: fieldEmergenceLossPct,
  } = input
  if (![fieldHectares, targetPlantsPerM2, thousandGrainWeightG].every(value => inRange(value, 0.001, 1_000_000)))
    throw new RangeError('Give the field area, the target plants per m² and the thousand-grain weight.')
  if (!inRange(germinationPct, 1, 100) || !inRange(purityPct, 1, 100) || !inRange(fieldEmergenceLossPct, 0, 99))
    throw new RangeError('Give the germination and purity of the seed lot and the expected emergence loss, in per cent.')
  if ((germinationPct / 100) * (purityPct / 100) * (1 - fieldEmergenceLossPct / 100) < 0.1)
    throw new RangeError('Fewer than one seed in ten would establish: this lot is not fit to sow.')

  const zoneInput = input.zoneMultipliers?.length ? input.zoneMultipliers : [{ zoneName: 'Whole field', sharePct: 100, rateMultiplier: 1 }]
  if (!zoneInput.every(zone => inRange(zone?.sharePct, 0, 100) && inRange(zone.rateMultiplier, 0.1, 3)))
    throw new RangeError('Give every zone its share of the field (0 to 100 %) and its rate multiplier (0.1 to 3).')
  const shareTotal = zoneInput.reduce((sum, zone) => sum + zone.sharePct, 0)
  if (Math.abs(shareTotal - 100) > 0.5)
    throw new RangeError(`The zones cover ${Number(shareTotal.toFixed(1))} % of the field, not 100 %.`)

  const base = seedRate({ targetPlantsPerM2, thousandGrainWeightG, germinationPct, purityPct, fieldEmergenceLossPct })
  const zones = zoneInput.map((zone, idx) => {
    const hectares = fieldHectares * (zone.sharePct / shareTotal)
    const rate = base.kgPerHa * zone.rateMultiplier
    return {
      zoneName: typeof zone.zoneName === 'string' && zone.zoneName.trim() ? zone.zoneName.trim().slice(0, 80) : `Zone ${idx + 1}`,
      hectares: Number(hectares.toFixed(2)),
      seedRateKgHa: Number(rate.toFixed(1)),
      zoneSeedKg: Number((hectares * rate).toFixed(1)),
    }
  })
  const totalSeedKg = Number(zones.reduce((sum, zone) => sum + zone.zoneSeedKg, 0).toFixed(1))

  return {
    crop: crop.trim().slice(0, 80),
    baseSeedRateKgHa: Number(base.kgPerHa.toFixed(1)),
    baseSeedsPerM2: Math.round(base.seedsPerM2),
    totalSeedKg,
    bagsRequired: inRange(bagSizeKg, 0.001, 1_000_000) ? Math.ceil(totalSeedKg / bagSizeKg) : null,
    estimatedSeedCostEur: inRange(seedPriceEurPerKg, 0, 1_000_000) ? Number((totalSeedKg * seedPriceEurPerKg).toFixed(2)) : null,
    zones,
  }
}
