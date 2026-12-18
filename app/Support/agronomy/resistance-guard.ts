/**
 * Herbicide Resistance Action Committee (HRAC) Mode-of-Action (MoA)
 * Rotation Guard.
 *
 * Flags consecutive single-MoA herbicide applications on the same parcel
 * (especially on high-resistance weeds like Alopecurus myosuroides / blackgrass
 * and Lolium / ryegrass) and recommends MoA rotation or mechanical/spot-spray
 * diversification.
 */

export interface HerbicideHistoryEntry {
  seasonYear: number
  productName: string
  hracGroup: string
  targetWeed: string
}

export interface ResistanceAssessment {
  parcelName: string
  proposedHracGroup: string
  riskLevel: 'low' | 'moderate' | 'high_resistance_risk'
  consecutiveSeasonsSameMoa: number
  highRiskWeedTargeted: boolean
  warnings: string[]
  recommendedAlternativeGroups: string[]
}

const HIGH_RESISTANCE_WEEDS = ['blackgrass', 'alopecurus', 'ackerfuchsschwanz', 'ryegrass', 'lolium', 'windhalm', 'apera']
const STANDARD_ROTATION_GROUPS = ['1', '2', '3', '5', '12', '15', '23']

function normalizeGroup(group: string): string {
  return group.toUpperCase().replace(/^GROUP\s+/i, '').trim()
}

export function evaluateHerbicideResistanceRisk(input: {
  parcelName: string
  proposedHracGroup: string
  targetWeed: string
  history: readonly HerbicideHistoryEntry[]
}): ResistanceAssessment {
  const proposed = normalizeGroup(String(input.proposedHracGroup ?? ''))
  const validEntries = (Array.isArray(input.history) ? input.history.slice(0, 200) : [])
    .filter((item): item is HerbicideHistoryEntry => Boolean(item && typeof item === 'object' && Number.isFinite(item.seasonYear)))

  // Group applied MoAs by seasonYear so multi-MoA passes in the same season don't mask consecutive years
  const groupsByYear = new Map<number, Set<string>>()
  for (const item of validEntries) {
    const yr = Math.floor(item.seasonYear)
    const set = groupsByYear.get(yr) ?? new Set<string>()
    set.add(normalizeGroup(String(item.hracGroup ?? '')))
    groupsByYear.set(yr, set)
  }
  const yearsDesc = [...groupsByYear.keys()].sort((a, b) => b - a)

  let consecutive = 0
  let prevYear: number | null = null
  for (const yr of yearsDesc) {
    if (prevYear !== null && prevYear - yr > 1)
      break
    const used = groupsByYear.get(yr)!
    if (used.has(proposed)) {
      consecutive += 1
      prevYear = yr
    }
    else {
      break
    }
  }

  const weedLower = String(input.targetWeed ?? '').toLowerCase()
  const highRiskWeedTargeted = HIGH_RESISTANCE_WEEDS.some(w => weedLower.includes(w))
  const warnings: string[] = []

  if (consecutive >= 2)
    warnings.push(`HRAC Group ${proposed} has already been applied for ${consecutive} consecutive season(s) on ${input.parcelName}.`)
  else if (consecutive === 1 && highRiskWeedTargeted)
    warnings.push(`Back-to-back HRAC Group ${proposed} on high-resistance target "${input.targetWeed}" accelerates metabolic resistance.`)

  const riskLevel: ResistanceAssessment['riskLevel'] = consecutive >= 2 || (consecutive >= 1 && highRiskWeedTargeted && (proposed === '1' || proposed === '2'))
    ? 'high_resistance_risk'
    : consecutive >= 1
      ? 'moderate'
      : 'low'

  const recentGroups = new Set<string>([proposed])
  for (const yr of yearsDesc.slice(0, 2)) {
    for (const g of groupsByYear.get(yr) ?? []) recentGroups.add(g)
  }
  const recommendedAlternativeGroups = STANDARD_ROTATION_GROUPS.filter(g => !recentGroups.has(g)).slice(0, 3)

  return {
    parcelName: String(input.parcelName ?? '').trim().slice(0, 120),
    proposedHracGroup: proposed,
    riskLevel,
    consecutiveSeasonsSameMoa: consecutive,
    highRiskWeedTargeted,
    warnings,
    recommendedAlternativeGroups,
  }
}
