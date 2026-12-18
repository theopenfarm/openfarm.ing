/**
 * Apiary / Beekeeper Varroa destructor Mite & Pollinator-Corridor Coordination Engine.
 */

export interface ApiaryCoordinationInput {
  apiaryName: string
  hiveCount: number
  naturalMiteDropPerDay: number
  monthNumber: number // 1..12
  nearbySprayScheduledWithin48h?: boolean
  sprayBeeClass?: 'B1' | 'B2' | 'B4'
  pollinationFeeEurPerHive?: number
}

export interface ApiaryCoordinationVerdict {
  apiaryName: string
  varroaStatus: 'low' | 'monitor' | 'treat_urgently'
  recommendedVarroaTreatment: string
  beekeeperAdvanceNoticeRequired: boolean
  pollinationRevenueEur: number
  advisories: string[]
}

export function evaluateApiaryAndPollinators(input: ApiaryCoordinationInput): ApiaryCoordinationVerdict {
  const hives = Math.max(1, Math.floor(Number(input.hiveCount)))
  const drop = Math.max(0, Number(input.naturalMiteDropPerDay))
  const m = Math.max(1, Math.min(12, Math.floor(Number(input.monthNumber))))
  const fee = Math.max(0, Number(input.pollinationFeeEurPerHive ?? 65))

  // German bee-institute thresholds: July/Aug >= 5-10/day -> formic acid; Nov/Dec broodless -> oxalic acid.
  let varroaStatus: ApiaryCoordinationVerdict['varroaStatus'] = 'low'
  let recommendedVarroaTreatment = 'Continue bi-weekly sticky-board diagnostic counts.'
  if (drop >= 10 || (m >= 7 && m <= 9 && drop >= 5)) {
    varroaStatus = 'treat_urgently'
    recommendedVarroaTreatment = m >= 11 || m <= 2
      ? 'Broodless winter organic Oxalic Acid trickle/vaporization treatment.'
      : 'Post-harvest organic Formic Acid (60% ad us. vet.) short/long-term evaporator treatment.'
  }
  else if (drop >= 3) {
    varroaStatus = 'monitor'
    recommendedVarroaTreatment = 'Repeat 3-day mite drop check and schedule drone-brood removal.'
  }

  const beekeeperAdvanceNoticeRequired = Boolean(input.nearbySprayScheduledWithin48h && input.sprayBeeClass !== 'B4')
  const advisories: string[] = []
  if (beekeeperAdvanceNoticeRequired)
    advisories.push(`Send 48-hour advance notice to registered Imker for ${input.apiaryName} before ${input.sprayBeeClass ?? 'B2'} field treatment (move hives or restrict to post-flight dusk window).`)
  if (varroaStatus === 'treat_urgently')
    advisories.push(`High Varroa load (${drop} mites/day): ${recommendedVarroaTreatment}`)
  if (advisories.length === 0)
    advisories.push(`Apiary healthy (${drop} mites/day) with no conflicting nearby sprays within 48h.`)

  return {
    apiaryName: input.apiaryName.trim().slice(0, 120),
    varroaStatus,
    recommendedVarroaTreatment,
    beekeeperAdvanceNoticeRequired,
    pollinationRevenueEur: Number((hives * fee).toFixed(2)),
    advisories,
  }
}
