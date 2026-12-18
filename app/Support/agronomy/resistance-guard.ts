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
  const proposed = normalizeGroup(input.proposedHracGroup)
  const sorted = [...input.history].sort((a, b) => b.seasonYear - a.seasonYear)

  let consecutive = 0
  for (const item of sorted) {
    if (normalizeGroup(item.hracGroup) === proposed)
      consecutive += 1
    else
      break
  }

  const weedLower = input.targetWeed.toLowerCase()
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

  const recentGroups = new Set([proposed, ...sorted.slice(0, 2).map(h => normalizeGroup(h.hracGroup))])
  const recommendedAlternativeGroups = STANDARD_ROTATION_GROUPS.filter(g => !recentGroups.has(g)).slice(0, 3)

  return {
    parcelName: input.parcelName,
    proposedHracGroup: proposed,
    riskLevel,
    consecutiveSeasonsSameMoa: consecutive,
    highRiskWeedTargeted,
    warnings,
    recommendedAlternativeGroups,
  }
}
