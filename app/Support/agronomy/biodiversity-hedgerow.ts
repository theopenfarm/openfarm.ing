import { oz1aPayableHectares } from './gap-subsidy'

/**
 * Farmland Biodiversity, Pollinator Corridor Connectivity & German Hedgerow Rules:
 * the BNatSchG §39 seasonal cutting ban and the GAPKondV §19 removal ban.
 */

export const PRUNING_SCOPES = ['light_form_trim', 'heavy_coppice', 'removal'] as const

export interface BiodiversityHedgerowInput {
  arableHectares: number
  nonProductiveFlowerStripAndHedgeHa: number
  maxDistanceBetweenHabitatsM: number
  plannedPruningMonth: number // 1..12
  pruningScope: typeof PRUNING_SCOPES[number]
  /** The holding receives CAP payments. Left out, it counts as one that does. */
  capPaymentRecipient?: boolean
}

export interface BiodiversityHedgerowEvaluation {
  hedgeWorkPermitted: boolean
  blockedBy: ('bnatschg_39' | 'gapkondv_19')[]
  nonProductiveSharePct: number
  capOz1aEligible: boolean
  pollinatorConnectivity: 'connected' | 'fragmented_add_stepping_stone'
  advisories: string[]
}

export function evaluateBiodiversityHedgerow(input: BiodiversityHedgerowInput): BiodiversityHedgerowEvaluation {
  const advisories: string[] = []
  const validMonth = Number.isInteger(input.plannedPruningMonth) && input.plannedPruningMonth >= 1 && input.plannedPruningMonth <= 12
  const validScope = PRUNING_SCOPES.includes(input.pruningScope)
  const validArea = Number.isFinite(input.arableHectares) && input.arableHectares > 0
    && Number.isFinite(input.nonProductiveFlowerStripAndHedgeHa) && input.nonProductiveFlowerStripAndHedgeHa >= 0
    && Number.isFinite(input.maxDistanceBetweenHabitatsM) && input.maxDistanceBetweenHabitatsM >= 0

  if (!validMonth || !validScope || !validArea) {
    return {
      hedgeWorkPermitted: false,
      blockedBy: [],
      nonProductiveSharePct: 0,
      capOz1aEligible: false,
      pollinatorConnectivity: 'fragmented_add_stepping_stone',
      advisories: ['Invalid biodiversity or pruning schedule input (month 1-12, scope, or acreage); hedge work stays blocked.'],
    }
  }

  const month = input.plannedPruningMonth
  const blockedBy: BiodiversityHedgerowEvaluation['blockedBy'] = []
  // BNatSchG §39(5) Nr. 2: no cutting off, coppicing or removal from 1 March to 30 September. Gentle form cuts stay allowed.
  if (month >= 3 && month <= 9 && input.pruningScope !== 'light_form_trim') {
    blockedBy.push('bnatschg_39')
    advisories.push(`BNatSchG §39 statutory bird-nesting ban active (1 Mar - 30 Sep, month ${month}): defer heavy hedge/Knick cutting until October.`)
  }
  if (input.pruningScope === 'removal') {
    if (input.capPaymentRecipient !== false) {
      blockedBy.push('gapkondv_19')
      advisories.push('GAPKondV §19: a holding with CAP payments may not remove a hedge or Knick at any time of year. That covers hedges at least 10 m long and up to 15 m wide on average. The state authority can allow an exception.')
    }
    else {
      advisories.push('State nature protection law can protect hedges and Knicks too: ask the nature conservation authority before removing one.')
    }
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
    hedgeWorkPermitted: blockedBy.length === 0,
    blockedBy,
    nonProductiveSharePct,
    capOz1aEligible,
    pollinatorConnectivity,
    advisories,
  }
}
