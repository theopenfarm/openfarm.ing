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
  /** Total holding grassland area (ha) for annual DueV 170 kg N/ha/yr ceiling (prevents false flags on short rotational strips). */
  holdingGrasslandHectares?: number
  /** Total days per year the herd grazes this paddock (defaults to 365 if holdingGrasslandHectares is omitted). */
  annualGrazingDaysOnPaddock?: number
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
  const finiteOr = (v: unknown, fallback: number): number => {
    const n = Number(v)
    return Number.isFinite(n) ? n : fallback
  }
  const haRaw = Number(input.paddockHectares)
  const preRaw = Number(input.preGrazingCoverKgDmHa)
  const headRaw = Number(input.headCount)
  const weightRaw = Number(input.averageLiveweightKg)
  const validCore = Number.isFinite(haRaw) && haRaw > 0
    && Number.isFinite(preRaw) && preRaw >= 0
    && Number.isFinite(headRaw) && headRaw >= 1
    && Number.isFinite(weightRaw) && weightRaw > 0

  if (!validCore) {
    return {
      paddockName: String(input.paddockName ?? '').trim().slice(0, 120),
      paddockHectares: 0,
      herdGve: 0,
      stockingDensityGveHa: 0,
      estimatedAnnualOrganicNKgHa: 999,
      duev170Compliant: false,
      availableBiomassKgDm: 0,
      herdDailyDemandKgDm: 0,
      grazingDaysAvailable: 0,
      recommendedNextMoveDate: new Date().toISOString().slice(0, 10),
      overgrazingRisk: 'high_move_now',
      advisory: 'Fail-closed grazing guard: invalid or non-finite paddock area, cover, head count, or liveweight telemetry.',
    }
  }

  const ha = Math.max(0.1, haRaw)
  const preCover = Math.max(0, preRaw)
  const residual = Math.max(800, finiteOr(input.targetResidualKgDmHa ?? 1500, 1500))
  const dailyGrowth = Math.max(0, finiteOr(input.dailyGrowthKgDmHa ?? 45, 45))
  const head = Math.max(1, Math.floor(headRaw))
  const avgWeight = Math.max(25, weightRaw)
  const intakePct = Math.max(1.5, Math.min(4.5, finiteOr(input.intakePctLiveweight ?? 2.8, 2.8)))

  const herdGve = Number(((head * avgWeight) / 500).toFixed(2))
  const stockingDensityGveHa = Number((herdGve / ha).toFixed(2))
  // 1 GVE produces ~85 kg N/year. Evaluate DueV 170 kg N/ha/yr on annualized holding grassland or annual grazing days,
  // not instantaneous strip-grazing density when holding area or annual paddock grazing days are provided.
  const holdingHa = Number.isFinite(Number(input.holdingGrasslandHectares)) && Number(input.holdingGrasslandHectares) > 0
    ? Math.max(ha, Number(input.holdingGrasslandHectares))
    : ha
  const annualDays = Number.isFinite(Number(input.annualGrazingDaysOnPaddock)) && Number(input.annualGrazingDaysOnPaddock) >= 0
    ? Math.min(365, Number(input.annualGrazingDaysOnPaddock))
    : 365
  const annualGvePerHa = (herdGve / holdingHa) * (annualDays / 365)
  const estimatedAnnualOrganicNKgHa = Number((annualGvePerHa * 85).toFixed(1))
  const duev170Compliant = estimatedAnnualOrganicNKgHa <= 170

  const netCoverPerHa = Math.max(0, preCover - residual)
  const availableBiomassKgDm = Number((netCoverPerHa * ha).toFixed(0))
  const herdDailyDemandKgDm = Number((head * avgWeight * (intakePct / 100)).toFixed(1))
  const netDailyDrawKgDm = Math.max(1, herdDailyDemandKgDm - dailyGrowth * ha * 0.5)

  // Cap grazingDaysAvailable to 3650 days (10 years) before Date math to prevent RangeError on Invalid Date.
  const grazingDaysAvailable = netCoverPerHa <= 0
    ? 0
    : Math.min(3650, Math.max(0, Number((availableBiomassKgDm / netDailyDrawKgDm).toFixed(1))))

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
    paddockName: String(input.paddockName ?? '').trim().slice(0, 120),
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
