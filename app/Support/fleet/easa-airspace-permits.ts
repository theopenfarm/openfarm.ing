import { canonicalJson, sha256Hex } from '../security/privacy'

/**
 * German LuftVO §§ 21, 21h(3), 21i, LuftVG §25 & BGB §905 Airspace Clearance,
 * Controlled Airspace (DFS CTR 50 m Allgemeinverfügung), Critical Infrastructure
 * Setbacks, Emergency-Scene Lockout & Landowner Takeoff/Overflight Consent Gate.
 */

export interface EasaAirspacePermitInput {
  /** LuftVG §25: written landowner consent for takeoff/landing parcel. */
  takeoffLandownerConsentVerified: boolean
  /** True when operating inside Controlled Airspace (CTR around international/regional airport). */
  insideControlledAirspaceCtr: boolean
  plannedAltitudeAglM: number
  distanceToAirportFenceM?: number
  dfsAtcClearanceRef?: string
  /** LuftVO §21h(3) Nr. 7: overflight of residential property (Wohngrundstück). */
  overResidentialProperty: boolean
  residentialOwnerConsentVerified?: boolean
  mtomKg: number
  carriesOpticalOrAcousticSensor: boolean
  isLocalDaytime06To22: boolean
  /** LuftVO §21h(3) Nr. 1-11 sensitive facility flags & written exemptions. */
  activeEmergencyServiceSceneWithin100m: boolean
  incidentCommanderClearance?: boolean
  within100mOfIndustrialSevesoOrPowerPlant: boolean
  facilityOperatorConsentVerified?: boolean
  within100mOfFederalHighwayRailOrWaterway: boolean
  lateralDistanceToTransportCorridorM?: number
  transportAuthorityExemptionVerified?: boolean
}

export interface EasaAirspacePermitVerdict {
  standard: 'DE-LuftVO-21-21h-LuftVG-25-BGB-905-v1'
  cleared: boolean
  violations: string[]
  warnings: string[]
  legalReferences: string[]
  verdictSha256: string
}

export function evaluateGermanAirspacePermits(input: EasaAirspacePermitInput): EasaAirspacePermitVerdict {
  const violations: string[] = []
  const warnings: string[] = []
  const legalReferences = [
    'LuftVG §25 & BGB §905 (Landowner Consent for Takeoff, Landing & Low-Altitude Overflight)',
    'LuftVO §21 & DFS Allgemeinverfügung (Controlled Airspace CTR 50 m AGL / 1.5 km Fence Rules)',
    'LuftVO §21h(3) Nr. 1-11 (Residential, Emergency Scene, SEVESO/Energy & Transport Corridor Zones)',
  ]

  if (!input.takeoffLandownerConsentVerified) {
    violations.push('LuftVG §25 / BGB §905: written landowner consent is required for takeoff and landing on the parcel.')
  }

  if (input.activeEmergencyServiceSceneWithin100m && input.incidentCommanderClearance !== true) {
    violations.push('LuftVO §21h(3) Nr. 11: operating within 100 m of an active police, fire, rescue, or disaster scene is strictly prohibited without incident-commander clearance.')
  }

  if (input.insideControlledAirspaceCtr) {
    const hasAtc = Boolean(String(input.dfsAtcClearanceRef ?? '').trim())
    const distOk = (input.distanceToAirportFenceM ?? 0) >= 1500
    const underGeneralPermit = input.plannedAltitudeAglM <= 50 && distOk
    if (!hasAtc && !underGeneralPermit) {
      violations.push(`LuftVO §21 / DFS CTR Allgemeinverfügung: CTR flight at ${input.plannedAltitudeAglM} m AGL (distance to fence: ${input.distanceToAirportFenceM ?? 0} m) exceeds the 50 m AGL / 1.5 km general clearance and requires individual DFS ATC clearance.`)
    }
  }

  if (input.overResidentialProperty && input.residentialOwnerConsentVerified !== true) {
    const exemptTiny = input.mtomKg <= 0.25 && !input.carriesOpticalOrAcousticSensor
    const exemptHighDay = input.plannedAltitudeAglM >= 100 && input.isLocalDaytime06To22
    if (!exemptTiny && !exemptHighDay) {
      violations.push('LuftVO §21h(3) Nr. 7: overflight of residential property with optical/acoustic sensors or > 250 g below 100 m AGL requires explicit owner/occupant consent.')
    }
    else if (!exemptTiny) {
      warnings.push('LuftVO §21h(3) Nr. 7c: without the owner\'s consent the overflight is only allowed when no other route exists, consent cannot reasonably be obtained, residents were told beforehand and noise limits are kept. These were not checked.')
    }
  }

  if (input.within100mOfIndustrialSevesoOrPowerPlant && input.facilityOperatorConsentVerified !== true) {
    violations.push('LuftVO §21h(3) Nr. 3: flight within 100 m of industrial SEVESO plants, substations, or energy generation/distribution facilities requires operator consent.')
  }

  if (input.within100mOfFederalHighwayRailOrWaterway && input.transportAuthorityExemptionVerified !== true) {
    const lat = input.lateralDistanceToTransportCorridorM ?? 0
    const oneToOneOk = lat > 10 && lat > input.plannedAltitudeAglM
    if (!oneToOneOk) {
      violations.push(`LuftVO §21h(3) Nr. 5: flight within 100 m of federal highways, railways, or waterways failed the 1:1 lateral safety rule (lateral ${lat} m vs altitude ${input.plannedAltitudeAglM} m, more than 10 m) and lacks authority exemption.`)
    }
  }

  const core = {
    standard: 'DE-LuftVO-21-21h-LuftVG-25-BGB-905-v1' as const,
    cleared: violations.length === 0,
    violations,
    warnings,
    legalReferences,
  }

  return {
    ...core,
    verdictSha256: sha256Hex(canonicalJson(core)),
  }
}
