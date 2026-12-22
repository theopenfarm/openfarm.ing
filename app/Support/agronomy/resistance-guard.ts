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
  productName?: string
  hracGroup: string
  targetWeed?: string
}

export interface ResistanceAssessment {
  parcelName: string
  proposedHracGroup: string
  /** `not_assessed` when the parcel has no herbicide record to judge by. */
  riskLevel: 'low' | 'moderate' | 'high_resistance_risk' | 'not_assessed'
  /** Unbroken run of earlier seasons, back from the one before `seasonYear`, that used this group. */
  consecutiveSeasonsSameMoa: number
  /** The group was already applied in the season the pass is planned for. */
  alreadyUsedThisSeason: boolean
  highRiskWeedTargeted: boolean
  warnings: string[]
  recommendedAlternativeGroups: string[]
}

/** HRAC mode-of-action groups as numbered since 2020; the old letters are not comparable with them. */
export const HRAC_GROUPS = [0, 1, 2, 3, 4, 5, 6, 9, 10, 12, 13, 14, 15, 18, 19, 22, 23, 24, 27, 28, 29, 30, 31, 32, 33, 34] as const

const HIGH_RESISTANCE_WEEDS = ['blackgrass', 'alopecurus', 'ackerfuchsschwanz', 'ryegrass', 'lolium', 'windhalm', 'apera']
const STANDARD_ROTATION_GROUPS = ['1', '2', '3', '5', '12', '15', '23']

function normalizeGroup(group: string): string {
  return group.toUpperCase().replace(/^GROUP\s+/i, '').trim()
}

export function evaluateHerbicideResistanceRisk(input: {
  parcelName: string
  proposedHracGroup: string
  targetWeed: string
  /** The season the proposed pass is for. */
  seasonYear: number
  history: readonly HerbicideHistoryEntry[]
}): ResistanceAssessment {
  const proposed = normalizeGroup(String(input.proposedHracGroup ?? ''))
  const season = Number(input.seasonYear)
  if (!Number.isInteger(season))
    throw new RangeError('Give the season the herbicide pass is for.')
  // Only the parcel's record up to this season counts.
  const validEntries = (Array.isArray(input.history) ? input.history.slice(0, 200) : [])
    .filter((item): item is HerbicideHistoryEntry => Boolean(item && typeof item === 'object' && Number.isFinite(item.seasonYear) && Math.floor(item.seasonYear) <= season))

  // Group applied MoAs by seasonYear so multi-MoA passes in the same season don't mask consecutive years
  const groupsByYear = new Map<number, Set<string>>()
  for (const item of validEntries) {
    const yr = Math.floor(item.seasonYear)
    const set = groupsByYear.get(yr) ?? new Set<string>()
    set.add(normalizeGroup(String(item.hracGroup ?? '')))
    groupsByYear.set(yr, set)
  }
  const yearsDesc = [...groupsByYear.keys()].sort((a, b) => b - a)

  // The run counts back from last season: a run that ended years ago is no streak,
  // and a season without this group, or without any record, breaks it.
  const alreadyUsedThisSeason = groupsByYear.get(season)?.has(proposed) ?? false
  let consecutive = 0
  for (let yr = season - 1; groupsByYear.get(yr)?.has(proposed); yr -= 1)
    consecutive += 1

  const weedLower = String(input.targetWeed ?? '').toLowerCase()
  const highRiskWeedTargeted = HIGH_RESISTANCE_WEEDS.some(w => weedLower.includes(w))
  const warnings: string[] = []
  if (groupsByYear.size === 0)
    warnings.push(`No herbicide record for ${input.parcelName}: the resistance risk is not assessed. Add the groups used in earlier seasons.`)

  if (consecutive >= 2)
    warnings.push(`HRAC Group ${proposed} has already been applied for ${consecutive} consecutive season(s) on ${input.parcelName}.`)
  else if (consecutive === 1 && highRiskWeedTargeted)
    warnings.push(`Back-to-back HRAC Group ${proposed} on high-resistance target "${input.targetWeed}" accelerates metabolic resistance.`)
  if (alreadyUsedThisSeason)
    warnings.push(`HRAC Group ${proposed} was already applied on ${input.parcelName} this season; a second pass of the same mode of action selects for resistance.`)

  const riskLevel: ResistanceAssessment['riskLevel'] = consecutive >= 2 || (consecutive >= 1 && highRiskWeedTargeted && (proposed === '1' || proposed === '2'))
    ? 'high_resistance_risk'
    : consecutive >= 1 || alreadyUsedThisSeason
      ? 'moderate'
      : groupsByYear.size === 0 ? 'not_assessed' : 'low'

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
    alreadyUsedThisSeason,
    highRiskWeedTargeted,
    warnings,
    recommendedAlternativeGroups,
  }
}
