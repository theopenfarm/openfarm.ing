import { oz1aPayableHectares } from './gap-subsidy'

/**
 * Farmland Biodiversity, Pollinator Corridor Connectivity & German BNatSchG §39
 * Seasonal Hedgerow / Reed Pruning Ban Guard.
 */

export interface BiodiversityHedgerowInput {
  arableHectares: number
  nonProductiveFlowerStripAndHedgeHa: number
  maxDistanceBetweenHabitatsM: number
  plannedPruningMonth: number // 1..12
  pruningScope: 'light_form_trim' | 'heavy_coppice_or_removal'
}

export interface BiodiversityHedgerowEvaluation {
  bnatschg39PruningPermitted: boolean
  nonProductiveSharePct: number
  capOz1aEligible: boolean
  pollinatorConnectivity: 'connected' | 'fragmented_add_stepping_stone'
  advisories: string[]
}

const VALID_SCOPES = new Set(['light_form_trim', 'heavy_coppice_or_removal'])

export function evaluateBiodiversityHedgerow(input: BiodiversityHedgerowInput): BiodiversityHedgerowEvaluation {
  const advisories: string[] = []
  const validMonth = Number.isInteger(input.plannedPruningMonth) && input.plannedPruningMonth >= 1 && input.plannedPruningMonth <= 12
  const validScope = VALID_SCOPES.has(input.pruningScope)
  const validArea = Number.isFinite(input.arableHectares) && input.arableHectares > 0
    && Number.isFinite(input.nonProductiveFlowerStripAndHedgeHa) && input.nonProductiveFlowerStripAndHedgeHa >= 0
    && Number.isFinite(input.maxDistanceBetweenHabitatsM) && input.maxDistanceBetweenHabitatsM >= 0

  if (!validMonth || !validScope || !validArea) {
    return {
      bnatschg39PruningPermitted: false,
      nonProductiveSharePct: 0,
      capOz1aEligible: false,
      pollinatorConnectivity: 'fragmented_add_stepping_stone',
      advisories: ['Invalid biodiversity or pruning schedule input (month 1-12, scope, or acreage); pruning blocked fail-closed under BNatSchG §39.'],
    }
  }

  const month = input.plannedPruningMonth
  // German BNatSchG §39(5): heavy cutting/removal of hedges/bushes/reeds banned 1 March through 30 September (months 3..9)
  const inBanWindow = month >= 3 && month <= 9
  const bnatschg39PruningPermitted = !(inBanWindow && input.pruningScope === 'heavy_coppice_or_removal')
  if (!bnatschg39PruningPermitted) {
    advisories.push(`BNatSchG §39 statutory bird-nesting ban active (1 Mar - 30 Sep, month ${month}): defer heavy hedge/Knick cutting until October.`)
  }

  const share = (input.nonProductiveFlowerStripAndHedgeHa / input.arableHectares) * 100
  const nonProductiveSharePct = Number(share.toFixed(2))
  // One rule for OER 1a, shared with the payment estimate: no minimum share, paid up to 8 % of the arable land.
  const capOz1aEligible = oz1aPayableHectares(input.arableHectares, input.nonProductiveFlowerStripAndHedgeHa) > 0
  if (share < 4) {
    advisories.push(`Non-productive biodiversity share (${nonProductiveSharePct}%) below 4% benchmark: add perennial wildflower margins for CAP Eco-Scheme OZ 1a/1b.`)
  }
  else if (share > 8) {
    advisories.push(`Non-productive share (${nonProductiveSharePct}%) exceeds the 8% ÖR 1a payment cap; the area above it is not paid.`)
  }
  if (capOz1aEligible)
    advisories.push('ÖR 1a pays for fallow arable land only, in areas of at least 0.1 ha without fertiliser or pesticides all year. Hedges do not count.')

  // Wild solitary bees forage most effectively within <= 300 m of nesting habitats
  const pollinatorConnectivity: BiodiversityHedgerowEvaluation['pollinatorConnectivity'] = input.maxDistanceBetweenHabitatsM <= 300
    ? 'connected'
    : 'fragmented_add_stepping_stone'
  if (pollinatorConnectivity === 'fragmented_add_stepping_stone') {
    advisories.push(`Habitat gap (${input.maxDistanceBetweenHabitatsM} m > 300 m): place a 6 m flower stepping-stone strip along tramline headland.`)
  }

  return {
    bnatschg39PruningPermitted,
    nonProductiveSharePct,
    capOz1aEligible,
    pollinatorConnectivity,
    advisories,
  }
}
