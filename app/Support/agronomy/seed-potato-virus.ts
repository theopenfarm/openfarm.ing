/**
 * Seed-Potato Aphid Vector Pressure (Myzus persicae), PVY Isolation &
 * German SaatkartoffelV Haulm-Desiccation Compliance Guard.
 */

export type SeedPotatoCategory = 'S' | 'SE' | 'E' | 'A'

export interface SeedPotatoVirusInput {
  parcelName: string
  category: SeedPotatoCategory
  myzusPersicaePerYellowTrap: number
  cumulativeVectorIndex: number
  isolationDistanceToWareMeters: number
  daysUntilHaulmKillDeadline: number
  roguingCompleted: boolean
}

export interface SeedPotatoVirusResult {
  parcelName: string
  category: SeedPotatoCategory
  requiredIsolationMeters: number
  isolationCompliant: boolean
  pvyRiskLevel: 'low' | 'moderate' | 'high' | 'downgrade_imminent'
  haulmDesiccationAction: 'monitor' | 'schedule_within_72h' | 'immediate_haulm_kill'
  findings: string[]
  recommendations: string[]
}

const ISOLATION_FLOORS: Record<SeedPotatoCategory, number> = {
  S: 500,
  SE: 250,
  E: 150,
  A: 100,
}

export function evaluateSeedPotatoVirus(input: SeedPotatoVirusInput): SeedPotatoVirusResult {
  const validCategory = typeof input.category === 'string' && Object.prototype.hasOwnProperty.call(ISOLATION_FLOORS, input.category)
  const category: SeedPotatoCategory = validCategory ? input.category : 'S'
  const requiredIsolationMeters = ISOLATION_FLOORS[category]
  const findings: string[] = []
  const recommendations: string[] = []

  const invalid = !validCategory
    || !Number.isFinite(input.myzusPersicaePerYellowTrap) || input.myzusPersicaePerYellowTrap < 0
    || !Number.isFinite(input.cumulativeVectorIndex) || input.cumulativeVectorIndex < 0
    || !Number.isFinite(input.isolationDistanceToWareMeters) || input.isolationDistanceToWareMeters < 0
    || !Number.isFinite(input.daysUntilHaulmKillDeadline)

  if (invalid) {
    return {
      parcelName: input.parcelName,
      category,
      requiredIsolationMeters,
      isolationCompliant: false,
      pvyRiskLevel: 'downgrade_imminent',
      haulmDesiccationAction: 'immediate_haulm_kill',
      findings: [
        !validCategory
          ? `Unknown seed-potato category "${String(input.category)}"; defaulting to strictest S-class (500 m) fail-closed.`
          : 'Non-finite or negative aphid/isolation/deadline telemetry; seed certification guard failed closed.',
      ],
      recommendations: ['Verify SaatkartoffelV category (S/SE/E/A), yellow-trap counts, and Anerkennungsstelle deadline.'],
    }
  }

  const isolationCompliant = input.isolationDistanceToWareMeters >= requiredIsolationMeters
  let pvyRiskLevel: SeedPotatoVirusResult['pvyRiskLevel'] = 'low'
  let haulmDesiccationAction: SeedPotatoVirusResult['haulmDesiccationAction'] = 'monitor'

  if (!isolationCompliant) {
    pvyRiskLevel = 'high'
    findings.push(`Isolation distance ${input.isolationDistanceToWareMeters} m is below ${requiredIsolationMeters} m requirement for category ${category} seed potatoes.`)
    recommendations.push('Buffer parcel perimeter and verify SaatkartoffelV certification eligibility with Anerkennungsstelle.')
  }

  if (input.daysUntilHaulmKillDeadline <= 0) {
    pvyRiskLevel = 'downgrade_imminent'
    haulmDesiccationAction = 'immediate_haulm_kill'
    findings.push(`Statutory haulm-kill deadline missed (${input.daysUntilHaulmKillDeadline} days remaining): immediate certification downgrade risk under SaatkartoffelV.`)
    recommendations.push('Execute haulm desiccation immediately and notify Anerkennungsstelle regarding tuber virus sampling.')
  }
  else if (input.myzusPersicaePerYellowTrap >= 15 || input.cumulativeVectorIndex >= 80) {
    pvyRiskLevel = 'downgrade_imminent'
    haulmDesiccationAction = 'immediate_haulm_kill'
    findings.push(`Severe aphid flight pressure (${input.myzusPersicaePerYellowTrap} Myzus persicae/trap, vector index ${input.cumulativeVectorIndex}).`)
    recommendations.push('Execute mechanical/chemical haulm desiccation immediately to halt PVY translocation into daughter tubers.')
  }
  else if (input.myzusPersicaePerYellowTrap >= 5 || input.cumulativeVectorIndex >= 40 || input.daysUntilHaulmKillDeadline <= 3) {
    pvyRiskLevel = pvyRiskLevel === 'low' ? 'moderate' : pvyRiskLevel
    haulmDesiccationAction = 'schedule_within_72h'
    findings.push(`Elevated PVY pressure or haulm-kill deadline within ${input.daysUntilHaulmKillDeadline} days.`)
    recommendations.push('Schedule haulm desiccation within 72 hours and inspect tubers for skin set after 14-21 days.')
  }

  if (!input.roguingCompleted) {
    if (pvyRiskLevel === 'low') pvyRiskLevel = 'moderate'
    findings.push('Field roguing of symptomatic virus/blackleg mother plants not yet logged.')
    recommendations.push('Complete positive roguing pass before canopy closure and log inspector sign-off.')
  }

  if (findings.length === 0) {
    findings.push(`Category ${category} seed parcel clean (${input.myzusPersicaePerYellowTrap} aphids/trap, ${input.isolationDistanceToWareMeters} m isolation).`)
  }

  return {
    parcelName: input.parcelName,
    category,
    requiredIsolationMeters,
    isolationCompliant,
    pvyRiskLevel,
    haulmDesiccationAction,
    findings,
    recommendations,
  }
}
