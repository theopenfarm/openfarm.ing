/**
 * Epidemic Biosecurity Quarantine Engine:
 * - African Swine Fever (ASP / ASF) Sperrzone I / II / III
 * - Avian Influenza (Gefluegelpest / HPAI) Aufstallungspflicht
 * - Bluetongue Virus (BTV-3) ruminant movement & vector controls
 */

import { AssessmentRefusal } from '../assessment-refusal'

export const HOLDING_LIVESTOCK_KINDS = ['pigs', 'poultry', 'cattle_sheep'] as const
export type HoldingLivestockKind = typeof HOLDING_LIVESTOCK_KINDS[number]
export const EPIDEMIC_DISEASE_KINDS = ['african_swine_fever', 'avian_influenza', 'bluetongue_btv3'] as const
export type EpidemicDiseaseKind = typeof EPIDEMIC_DISEASE_KINDS[number]
export type RestrictionZoneTier = 'none' | 'sperrzone_1_buffer' | 'sperrzone_2_infected' | 'sperrzone_3_outbreak'

export interface BiosecurityEvaluationInput {
  holdingName: string
  livestockKind: HoldingLivestockKind
  disease: EpidemicDiseaseKind
  distanceToOutbreakKm: number
  /** Inside a zone, a protection that is not confirmed is a gap. */
  wheelDisinfectionActive?: boolean
  indoorHousingActive?: boolean
  visitorLogEnforced?: boolean
  doublePerimeterFenceIntact?: boolean
}

export interface BiosecurityProtocolVerdict {
  holdingName: string
  disease: EpidemicDiseaseKind
  zoneTier: RestrictionZoneTier
  riskLevel: 'standard' | 'elevated' | 'quarantine_lockdown'
  dispatchPermitted: boolean
  mandatoryProtocols: string[]
  complianceGaps: string[]
  recommendedDroneTask: string
}

export function evaluateBiosecurityQuarantine(input: BiosecurityEvaluationInput): BiosecurityProtocolVerdict {
  if (!HOLDING_LIVESTOCK_KINDS.includes(input.livestockKind) || !EPIDEMIC_DISEASE_KINDS.includes(input.disease))
    throw new AssessmentRefusal('Say which animals are kept and which disease is reported.')
  const distKm = input.distanceToOutbreakKm
  // Without a distance no zone can be ruled out.
  if (!Number.isFinite(distKm) || distKm < 0)
    throw new AssessmentRefusal('The distance to the outbreak is not known, so no zone can be given.')
  let zoneTier: RestrictionZoneTier = 'none'
  if (distKm <= 3)
    zoneTier = 'sperrzone_3_outbreak'
  else if (distKm <= 10)
    zoneTier = 'sperrzone_2_infected'
  else if (distKm <= 25)
    zoneTier = 'sperrzone_1_buffer'

  const mandatoryProtocols: string[] = []
  const complianceGaps: string[] = []
  let recommendedDroneTask = 'Routine perimeter observation only.'

  if (zoneTier !== 'none') {
    mandatoryProtocols.push('Mandatory vehicle wheel-arch & boot disinfection gate before entering yard.')
    mandatoryProtocols.push('Strict visitor biosecurity logbook (72h livestock-free gap).')

    if (!input.wheelDisinfectionActive)
      complianceGaps.push('Vehicle wheel-disinfection station is not confirmed active inside an official restriction zone.')
    if (!input.visitorLogEnforced)
      complianceGaps.push('Visitor biosecurity sign-in is not confirmed.')

    if (input.disease === 'african_swine_fever' && input.livestockKind === 'pigs') {
      mandatoryProtocols.push('Double wild-boar-proof perimeter fencing (SchwHaltHygV) and zero raw-forage feeding from zone.')
      if (!input.doublePerimeterFenceIntact)
        complianceGaps.push('Double perimeter fence integrity is not verified for pig holding in ASP zone.')
      recommendedDroneTask = 'Dispatch thermal dawn/dusk perimeter sweep for wild boar wallows and carcasses within 500 m.'
    }
    else if (input.disease === 'avian_influenza' && input.livestockKind === 'poultry') {
      mandatoryProtocols.push('Mandatory indoor housing (Aufstallungspflicht) and covered wild-waterfowl exclusion netting.')
      if (!input.indoorHousingActive)
        complianceGaps.push('Poultry indoor housing (Aufstallungspflicht) is not confirmed active while inside HPAI zone.')
      recommendedDroneTask = 'Run passive wild-waterfowl pond/perimeter detection without disturbing housed flocks.'
    }
    else if (input.disease === 'bluetongue_btv3' && input.livestockKind === 'cattle_sheep') {
      mandatoryProtocols.push('Veterinary movement certificate + approved BTV-3 vaccination or vector-repellent pre-treatment before transport.')
      recommendedDroneTask = 'Monitor grazed mobs daily for lameness, lethargy, or isolated animals via thermal/RGB scouting.'
    }
  }
  else {
    mandatoryProtocols.push('Standard hygiene barriers and authorized delivery pass enforcement.')
  }

  const riskLevel: BiosecurityProtocolVerdict['riskLevel'] = zoneTier === 'sperrzone_3_outbreak' || complianceGaps.length > 0
    ? 'quarantine_lockdown'
    : zoneTier !== 'none'
      ? 'elevated'
      : 'standard'

  const dispatchPermitted = zoneTier !== 'sperrzone_3_outbreak' && complianceGaps.length === 0

  return {
    holdingName: input.holdingName.trim().slice(0, 120),
    disease: input.disease,
    zoneTier,
    riskLevel,
    dispatchPermitted,
    mandatoryProtocols,
    complianceGaps,
    recommendedDroneTask,
  }
}
