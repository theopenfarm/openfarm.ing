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
  const rawHives = Number(input.hiveCount)
  const rawDrop = Number(input.naturalMiteDropPerDay)
  const rawMonth = Number(input.monthNumber)
  const rawFee = Number(input.pollinationFeeEurPerHive ?? 65)

  const hives = Number.isFinite(rawHives) ? Math.max(1, Math.floor(rawHives)) : 1
  const drop = Number.isFinite(rawDrop) ? Math.max(0, rawDrop) : Number.NaN
  const m = Number.isFinite(rawMonth) ? Math.max(1, Math.min(12, Math.floor(rawMonth))) : 7
  const fee = Number.isFinite(rawFee) ? Math.max(0, rawFee) : 65

  // German bee-institute thresholds: July/Aug >= 5-10/day -> formic acid; Nov/Dec broodless -> oxalic acid.
  let varroaStatus: ApiaryCoordinationVerdict['varroaStatus'] = 'low'
  let recommendedVarroaTreatment = 'Continue bi-weekly sticky-board diagnostic counts.'
  if (!Number.isFinite(drop)) {
    varroaStatus = 'treat_urgently'
    recommendedVarroaTreatment = 'Invalid Varroa sticky-board count telemetry: inspect hives manually before clearing colony health.'
  }
  else if (drop >= 10 || (m >= 7 && m <= 9 && drop >= 5)) {
    varroaStatus = 'treat_urgently'
    recommendedVarroaTreatment = m >= 11 || m <= 2
      ? 'Broodless winter organic Oxalic Acid trickle/vaporization treatment.'
      : 'Post-harvest organic Formic Acid (60% ad us. vet.) short/long-term evaporator treatment.'
  }
  else if (drop >= 3) {
    varroaStatus = 'monitor'
    recommendedVarroaTreatment = 'Repeat 3-day mite drop check and schedule drone-brood removal.'
  }

  const normalizedClass = typeof input.sprayBeeClass === 'string' ? input.sprayBeeClass.trim().toUpperCase() : ''
  const isSafeB4 = normalizedClass === 'B4'
  const isB1 = normalizedClass === 'B1' || (Boolean(input.nearbySprayScheduledWithin48h) && normalizedClass !== 'B2' && normalizedClass !== 'B4')
  const beekeeperAdvanceNoticeRequired = Boolean(input.nearbySprayScheduledWithin48h && !isSafeB4)
  const advisories: string[] = []
  const safeName = typeof input.apiaryName === 'string' && input.apiaryName.trim()
    ? input.apiaryName.trim().slice(0, 120)
    : 'Registered Apiary'

  if (beekeeperAdvanceNoticeRequired) {
    if (isB1) {
      // BienSchV §2(1): B1 products are strictly prohibited on flowering crops or honeydew stands even after sunset!
      advisories.push(`BienSchV §2 B1 prohibition: Send 48-hour advance notice to registered Imker for ${safeName}. B1 products are strictly banned on flowering crops or honeydew-bearing stands at ALL hours (no dusk/night exception); relocate hives or cancel/substitute spray.`)
    }
    else {
      advisories.push(`Send 48-hour advance notice to registered Imker for ${safeName} before B2 field treatment (BienSchV §2(2): strictly after daily bee flight until 23:00, or relocate hives).`)
    }
  }
  if (varroaStatus === 'treat_urgently')
    advisories.push(Number.isFinite(drop) ? `High Varroa load (${drop} mites/day): ${recommendedVarroaTreatment}` : recommendedVarroaTreatment)
  else if (varroaStatus === 'monitor')
    advisories.push(`Varroa load to watch (${drop} mites/day): ${recommendedVarroaTreatment}`)
  // Only a low mite load with no spray conflict is called healthy.
  if (advisories.length === 0)
    advisories.push(`Apiary healthy (${drop} mites/day) with no conflicting nearby sprays within 48h.`)

  return {
    apiaryName: safeName,
    varroaStatus,
    recommendedVarroaTreatment,
    beekeeperAdvanceNoticeRequired,
    pollinationRevenueEur: Number((hives * fee).toFixed(2)),
    advisories,
  }
}
