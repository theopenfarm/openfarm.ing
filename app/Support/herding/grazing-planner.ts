/**
 * Pasture Biomass, Rotational Grazing Carrying Capacity & Stocking Density (GVE/ha) Planner.
 *
 * Computes available paddock grazing days from dry-matter biomass cover, herd GVE
 * (Grossvieheinheiten = 500 kg liveweight unit), and checks German DueV 170 kg N/ha
 * organic manure ceiling (~2.0 GVE/ha equivalent).
 */

export interface GrazingPlanInput {
  paddockName: string
  paddockHectares: number
  preGrazingCoverKgDmHa: number
  targetResidualKgDmHa?: number
  dailyGrowthKgDmHa?: number
  headCount: number
  averageLiveweightKg: number
  intakePctLiveweight?: number
  startDateIso?: string
}

export interface GrazingPlanVerdict {
  paddockName: string
  paddockHectares: number
  herdGve: number
  stockingDensityGveHa: number
  estimatedAnnualOrganicNKgHa: number
  duev170Compliant: boolean
  availableBiomassKgDm: number
  herdDailyDemandKgDm: number
  grazingDaysAvailable: number
  recommendedNextMoveDate: string
  overgrazingRisk: 'low' | 'moderate' | 'high_move_now'
  advisory: string
}

export function planRotationalGrazing(input: GrazingPlanInput): GrazingPlanVerdict {
  const ha = Math.max(0.1, Number(input.paddockHectares))
  const preCover = Math.max(0, Number(input.preGrazingCoverKgDmHa))
  const residual = Math.max(800, Number(input.targetResidualKgDmHa ?? 1500))
  const dailyGrowth = Math.max(0, Number(input.dailyGrowthKgDmHa ?? 45))
  const head = Math.max(1, Math.floor(Number(input.headCount)))
  const avgWeight = Math.max(25, Number(input.averageLiveweightKg))
  const intakePct = Math.max(1.5, Math.min(4.5, Number(input.intakePctLiveweight ?? 2.8)))

  const herdGve = Number(((head * avgWeight) / 500).toFixed(2))
  const stockingDensityGveHa = Number((herdGve / ha).toFixed(2))
  // 1 GVE produces roughly 85 kg N/year on pasture; annual equivalent across holding check.
  const estimatedAnnualOrganicNKgHa = Number((stockingDensityGveHa * 85).toFixed(1))
  const duev170Compliant = estimatedAnnualOrganicNKgHa <= 170

  const netCoverPerHa = Math.max(0, preCover - residual)
  const availableBiomassKgDm = Number((netCoverPerHa * ha).toFixed(0))
  const herdDailyDemandKgDm = Number((head * avgWeight * (intakePct / 100)).toFixed(1))
  const netDailyDrawKgDm = Math.max(1, herdDailyDemandKgDm - dailyGrowth * ha * 0.5)

  const grazingDaysAvailable = netCoverPerHa <= 0
    ? 0
    : Math.max(0, Number((availableBiomassKgDm / netDailyDrawKgDm).toFixed(1)))

  const startMs = input.startDateIso && Number.isFinite(Date.parse(input.startDateIso))
    ? Date.parse(input.startDateIso)
    : Date.now()
  const nextMoveMs = startMs + Math.floor(grazingDaysAvailable) * 86_400_000
  const recommendedNextMoveDate = new Date(nextMoveMs).toISOString().slice(0, 10)

  let overgrazingRisk: GrazingPlanVerdict['overgrazingRisk'] = 'low'
  let advisory = `Paddock supports ~${grazingDaysAvailable} grazing day(s) before reaching ${residual} kg DM/ha residual.`

  if (grazingDaysAvailable < 1.5) {
    overgrazingRisk = 'high_move_now'
    advisory = `Cover (${preCover} kg DM/ha) is near or below target residual (${residual} kg DM/ha): rotate herd to next paddock immediately.`
  }
  else if (grazingDaysAvailable < 3) {
    overgrazingRisk = 'moderate'
    advisory = `Less than 3 grazing days remaining (${grazingDaysAvailable}d): prepare autonomous herding move for ${recommendedNextMoveDate}.`
  }

  return {
    paddockName: input.paddockName.trim().slice(0, 120),
    paddockHectares: Number(ha.toFixed(2)),
    herdGve,
    stockingDensityGveHa,
    estimatedAnnualOrganicNKgHa,
    duev170Compliant,
    availableBiomassKgDm,
    herdDailyDemandKgDm,
    grazingDaysAvailable,
    recommendedNextMoveDate,
    overgrazingRisk,
    advisory,
  }
}
