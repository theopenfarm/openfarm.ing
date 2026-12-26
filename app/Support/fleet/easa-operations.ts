import { requireFacts } from '../assessment-refusal'
import { canonicalJson, sha256Hex } from '../security/privacy'
import { MIN_EU_AVIATION_LIABILITY_EUR } from './maintenance'
import { verifyEasaOperatorIdChecksum } from './remote-id'

/**
 * Strict EASA UAS Operation Category, Remote Pilot Competency, STS-01/STS-02,
 * SORA 2.5 SAIL, Direct Remote ID, LuftVO §21h Geographical Zone & LuftVG §37
 * Aviation Liability Compliance Gate.
 *
 * Implements Regulation (EU) 2019/947, Delegated Regulation (EU) 2019/945,
 * German LuftVO §21h, and LuftVG §37 / Reg. (EC) 785/2004 fail-closed.
 */

export const EASA_UAS_CLASSES = ['C0', 'C1', 'C2', 'C3', 'C4', 'C5', 'C6', 'legacy_unclassed', 'privately_built'] as const
export type EasaUasClass = typeof EASA_UAS_CLASSES[number]

export const EASA_OPERATION_MODES = ['vlos', 'bvlos', 'automated_dock'] as const
export type EasaOperationMode = typeof EASA_OPERATION_MODES[number]

export const EASA_PILOT_CERTIFICATES = ['none', 'A1_A3', 'A2', 'STS_01', 'STS_02', 'SPECIFIC_SORA'] as const
export type EasaPilotCertificate = typeof EASA_PILOT_CERTIFICATES[number]

export const EASA_POPULATION_DENSITIES = ['controlled_ground_area', 'sparsely_populated', 'populated', 'gathering_of_people'] as const
export type EasaPopulationDensity = typeof EASA_POPULATION_DENSITIES[number]

export const EASA_AIRSPACE_CLASSES = ['uncontrolled_rural_below_120m', 'uncontrolled_with_airfield_proximity', 'controlled_ctr_or_atZ', 'uspace_airspace'] as const
export type EasaAirspaceClass = typeof EASA_AIRSPACE_CLASSES[number]

export interface EasaOperationInput {
  mtomKg: number
  uasClassMark: EasaUasClass
  operationMode: EasaOperationMode
  plannedAltitudeAglM: number
  populationDensity: EasaPopulationDensity
  airspaceClass: EasaAirspaceClass
  overUninvolvedPeople: boolean
  overAssembliesOfPeople: boolean
  horizontalDistanceToUninvolvedM: number
  distanceToResidentialAreaM: number
  /** True when the flight drops material, seeds, or sprays plant-protection products. */
  dropsMaterialOrSprays: boolean
  isNightFlight: boolean
  greenAntiCollisionStrobeActive: boolean
  directRemoteIdActive: boolean
  geoAwarenessUpdated: boolean
  operatorRegistrationId: string
  pilotAgeYears: number
  pilotCertificate: EasaPilotCertificate
  pilotCertificateExpiresAtIso?: string
  insuranceExpiresAtIso: string
  liabilityCoverEur: number
  /** Specific category authorisation / STS declaration / LUC reference and expiry. */
  specificAuthorisationRef?: string
  specificAuthorisationExpiresAtIso?: string
  /** Required with an operational authorisation; a standard scenario fixes it at 120 m. */
  specificAuthorisationMaxAglM?: number
  /** Optional C2 low-speed mode (<= 3 m/s) permitting 5 m horizontal distance under A2. */
  c2LowSpeedModeActive?: boolean
  /** German LuftVO §21h distances (m): to the nearest airfield, to a federal road, railway or federal waterway, and to a hospital or emergency scene. */
  distanceToAirfieldM: number
  distanceToFederalHighwayOrRailM: number
  distanceToHospitalOrEmergencyM: number
  insideNatureReserve: boolean
  /** Required inside a nature reserve. */
  natureReserveExemptionGranted?: boolean
  overResidentialProperty: boolean
  /** Required over residential property. */
  residentialPropertyOwnerConsent?: boolean
  /** True when operating in a declared U-Space airspace (Reg. (EU) 2021/664). */
  uspaceFlightAuthorisationId?: string
  /** Optional evaluation timestamp (ISO 8601); defaults to current UTC time. */
  evaluatedAtIso?: string
}

export interface EasaSoraSummary {
  intrinsicGroundRiskClass: number
  airRiskClass: 'ARC-a' | 'ARC-b' | 'ARC-c' | 'ARC-d'
  sail: 'I' | 'II' | 'III' | 'IV' | 'V' | 'VI'
  containmentLevel: 'basic' | 'enhanced'
  independentFtsRequired: boolean
  recommendedPathway: 'STS-01' | 'STS-02' | 'SORA_OPERATIONAL_AUTHORISATION' | 'LUC_OR_CERTIFIED'
}

export interface EasaOperationVerdict {
  compliant: boolean
  category: 'open_A1' | 'open_A2' | 'open_A3' | 'specific' | 'certified_required'
  requiredCertificate: EasaPilotCertificate
  remoteIdMandatory: boolean
  geoAwarenessMandatory: boolean
  specificAuthorisationRequired: boolean
  soraEstimate: EasaSoraSummary | null
  violations: string[]
  warnings: string[]
  legalReferences: string[]
  verdictSha256: string
}

const EASA_PUBLIC_RE = /^[A-Z]{3}[a-z0-9]{13}$/
const EASA_FULL_RE = /^([A-Z]{3})([a-z0-9]{12})([a-z0-9])-([a-z0-9]{3})$/

const CERT_RANK: Record<EasaPilotCertificate, number> = {
  none: 0,
  A1_A3: 1,
  A2: 2,
  STS_01: 3,
  STS_02: 4,
  SPECIFIC_SORA: 5,
}

function estimateSora(input: EasaOperationInput): EasaSoraSummary {
  // SORA 2.5 intrinsic Ground Risk Class (iGRC) approximation by max characteristic dimension / MTOM and population band
  const sizeTier = input.mtomKg <= 4 ? 0 : input.mtomKg <= 25 ? 1 : input.mtomKg <= 150 ? 2 : 3
  const iGrcTable: Record<EasaPopulationDensity, [number, number, number, number]> = {
    controlled_ground_area: [1, 2, 3, 4],
    sparsely_populated: [2, 3, 4, 5],
    populated: [4, 5, 6, 7],
    gathering_of_people: [7, 8, 9, 10],
  }
  const intrinsicGroundRiskClass = iGrcTable[input.populationDensity][sizeTier]!
  const airRiskClass: EasaSoraSummary['airRiskClass'] = input.airspaceClass === 'controlled_ctr_or_atZ'
    ? 'ARC-d'
    : input.airspaceClass === 'uncontrolled_with_airfield_proximity' || input.airspaceClass === 'uspace_airspace'
      ? 'ARC-c'
      : input.plannedAltitudeAglM > 120
        ? 'ARC-c'
        : 'ARC-b'

  // SORA SAIL matrix lookup (final GRC assumed == iGRC before tactical mitigations, conservative fail-closed)
  const sailIndex = Math.min(5, Math.max(0,
    intrinsicGroundRiskClass <= 2
      ? (airRiskClass === 'ARC-d' ? 4 : airRiskClass === 'ARC-c' ? 3 : 1)
      : intrinsicGroundRiskClass <= 4
        ? (airRiskClass === 'ARC-d' ? 5 : airRiskClass === 'ARC-c' ? 3 : 2)
        : intrinsicGroundRiskClass <= 6
          ? (airRiskClass === 'ARC-d' ? 5 : 4)
          : 5,
  ))
  const sails: EasaSoraSummary['sail'][] = ['I', 'II', 'III', 'IV', 'V', 'VI']
  const sail = sails[sailIndex]!

  let recommendedPathway: EasaSoraSummary['recommendedPathway'] = 'SORA_OPERATIONAL_AUTHORISATION'
  if (intrinsicGroundRiskClass >= 8 || input.overAssembliesOfPeople) {
    recommendedPathway = 'LUC_OR_CERTIFIED'
  }
  else if (
    input.operationMode === 'vlos'
    && input.uasClassMark === 'C5'
    && input.mtomKg <= 25
    && input.populationDensity === 'controlled_ground_area'
    && input.plannedAltitudeAglM <= 120
  ) {
    recommendedPathway = 'STS-01'
  }
  else if (
    input.operationMode === 'bvlos'
    && input.uasClassMark === 'C6'
    && input.mtomKg <= 25
    && (input.populationDensity === 'controlled_ground_area' || input.populationDensity === 'sparsely_populated')
    && input.plannedAltitudeAglM <= 120
  ) {
    recommendedPathway = 'STS-02'
  }

  return {
    intrinsicGroundRiskClass,
    airRiskClass,
    sail,
    containmentLevel: sailIndex >= 3 || input.populationDensity === 'populated' || input.populationDensity === 'gathering_of_people' ? 'enhanced' : 'basic',
    independentFtsRequired: sailIndex >= 2 || input.operationMode !== 'vlos' || input.mtomKg > 25,
    recommendedPathway,
  }
}

export function evaluateEasaOperation(input: EasaOperationInput): EasaOperationVerdict {
  const violations: string[] = []
  const warnings: string[] = []
  const legalReferences = [
    'Reg. (EU) 2019/947 (UAS Operations)',
    'Delegated Reg. (EU) 2019/945 (UAS Class Marks & Direct Remote ID)',
    'LuftVG §37 / §43 & Reg. (EC) 785/2004 (Aviation Liability Insurance)',
    'LuftVO §21h (German UAS Geographical Zones)',
  ]

  const nowMs = input.evaluatedAtIso ? Date.parse(input.evaluatedAtIso) : Date.now()
  if (!Number.isFinite(nowMs)) {
    violations.push('Unreadable evaluation timestamp: operation blocked fail-closed.')
  }

  // 1. Determine Open vs Specific vs Certified category (Reg. (EU) 2019/947 Art. 4-6)
  let category: EasaOperationVerdict['category'] = 'specific'
  const triggersSpecific = input.operationMode !== 'vlos'
    || input.mtomKg > 25
    || input.plannedAltitudeAglM > 120
    || input.dropsMaterialOrSprays
    || input.overAssembliesOfPeople
    || input.uasClassMark === 'C5'
    || input.uasClassMark === 'C6'

  if (input.overAssembliesOfPeople && input.mtomKg > 25) {
    category = 'certified_required'
    violations.push('Reg. (EU) 2019/947 Art. 6: flights over assemblies of people with MTOM > 25 kg fall into the Certified category.')
  }
  else if (!triggersSpecific) {
    // Attempt Open category classification (A1 -> A2 -> A3)
    const canA1 = (input.uasClassMark === 'C0' && input.mtomKg < 0.25)
      || (input.uasClassMark === 'C1' && input.mtomKg < 0.9)
      || ((input.uasClassMark === 'legacy_unclassed' || input.uasClassMark === 'privately_built') && input.mtomKg < 0.25)
    const minA2Dist = input.c2LowSpeedModeActive ? 5 : 30
    const canA2 = input.uasClassMark === 'C2' && input.mtomKg < 4 && !input.overUninvolvedPeople && input.horizontalDistanceToUninvolvedM >= minA2Dist
    const canA3 = !input.overUninvolvedPeople && input.distanceToResidentialAreaM >= 150 && input.mtomKg < 25

    if (canA1) {
      category = 'open_A1'
      if (input.uasClassMark === 'C1' && input.overUninvolvedPeople)
        warnings.push('UAS.OPEN.020(2): C1 aircraft must reasonably avoid flying over uninvolved persons and end any incidental overflight immediately.')
    }
    else if (canA2) {
      category = 'open_A2'
    }
    else if (canA3) {
      category = 'open_A3'
    }
    else {
      category = 'specific'
    }
  }

  if (input.overAssembliesOfPeople && category !== 'certified_required') {
    violations.push('Reg. (EU) 2019/947 Art. 4(1)(c): flying over assemblies of people is strictly prohibited in Open category and Standard Scenarios.')
  }

  // 2. Class-mark vs MTOM physical sanity check (Reg. (EU) 2019/945 Annex)
  const classMtomCap: Partial<Record<EasaUasClass, number>> = { C0: 0.25, C1: 0.9, C2: 4, C3: 25, C4: 25, C5: 25, C6: 25 }
  const cap = classMtomCap[input.uasClassMark]
  if (cap !== undefined && input.mtomKg >= cap && !(cap === 25 && input.mtomKg === 25)) {
    violations.push(`Delegated Reg. (EU) 2019/945: MTOM ${input.mtomKg} kg exceeds ${input.uasClassMark} class ceiling (${cap} kg).`)
  }

  // 3. Operator Registration ID validation (Reg. (EU) 2019/947 Art. 14 & AMC1 Art. 14(6))
  const typedOpId = String(input.operatorRegistrationId ?? '').trim()
  const normOpId = `${typedOpId.slice(0, 3).toUpperCase()}${typedOpId.slice(3).toLowerCase()}`
  const fullMatch = EASA_FULL_RE.exec(normOpId)
  if (fullMatch) {
    if (!verifyEasaOperatorIdChecksum(normOpId))
      violations.push('Reg. (EU) 2019/947 Art. 14: EASA Operator Registration ID failed Luhn mod 36 checksum verification.')
    warnings.push('AMC1 Art. 14(6): Strip the 3-character private suffix (-xxx) before loading the Operator ID into Direct Remote ID broadcast.')
  }
  else if (!EASA_PUBLIC_RE.test(normOpId)) {
    violations.push('Reg. (EU) 2019/947 Art. 14: invalid EASA Operator Registration ID (expected 16-character public ID such as DEU87awd3op2k1vq or full ID with checksum).')
  }

  // 4. Direct Remote ID & Geo-Awareness mandate (mandatory since 1 Jan 2024 for C1/C2/C3/C5/C6 and all Specific category)
  const remoteIdMandatory = category === 'specific' || category === 'certified_required'
    || ['C1', 'C2', 'C3', 'C5', 'C6'].includes(input.uasClassMark)
  const geoAwarenessMandatory = category === 'specific' || category === 'certified_required'
    || ['C1', 'C2', 'C3', 'C5', 'C6'].includes(input.uasClassMark)

  if (remoteIdMandatory && !input.directRemoteIdActive) {
    violations.push('Reg. (EU) 2019/945 & 2019/947 Art. 14: active Direct Remote ID (ASD-STAN prEN 4709-002) is mandatory for this UAS class/category.')
  }
  if (geoAwarenessMandatory && !input.geoAwarenessUpdated) {
    violations.push('Reg. (EU) 2019/947 UAS.OPEN.050 / UAS.SPEC.050: UAS geo-awareness database must be updated with current UAS geographical zones before flight.')
  }

  // 5. Night flight green flashing anti-collision light (UAS.OPEN.060(2)(g))
  if (input.isNightFlight && !input.greenAntiCollisionStrobeActive) {
    violations.push('Reg. (EU) 2019/947 UAS.OPEN.060(2)(g): night UAS flights require an active green flashing light on the aircraft.')
  }

  // 6. Remote Pilot Age & Competency Certificate + 5-year Validity (Art. 8-9, UAS.OPEN.070)
  const soraEstimate = category === 'specific' || category === 'certified_required' ? estimateSora(input) : null
  const requiredCertificate: EasaPilotCertificate = category === 'open_A1' && input.uasClassMark === 'C0'
    ? 'none'
    : category === 'open_A1' || category === 'open_A3'
      ? 'A1_A3'
      : category === 'open_A2'
        ? 'A2'
        : soraEstimate?.recommendedPathway === 'STS-01'
          ? 'STS_01'
          : soraEstimate?.recommendedPathway === 'STS-02'
            ? 'STS_02'
            : 'SPECIFIC_SORA'

  if (requiredCertificate !== 'none' && input.pilotAgeYears < 16) {
    violations.push(`Reg. (EU) 2019/947 Art. 9: minimum remote pilot age is 16 years (recorded: ${input.pilotAgeYears}).`)
  }
  if (CERT_RANK[input.pilotCertificate] < CERT_RANK[requiredCertificate]) {
    violations.push(`Reg. (EU) 2019/947 Art. 8: operation (${category}) requires remote pilot competency "${requiredCertificate}", but pilot holds "${input.pilotCertificate}".`)
  }
  if (requiredCertificate !== 'none') {
    if (!input.pilotCertificateExpiresAtIso) {
      violations.push('Reg. (EU) 2019/947 UAS.OPEN.070: remote pilot competency expiry date (5-year validity) must be verified before launch.')
    }
    else {
      const expMs = Date.parse(input.pilotCertificateExpiresAtIso)
      if (!Number.isFinite(expMs) || expMs <= nowMs)
        violations.push('Reg. (EU) 2019/947 UAS.OPEN.070: remote pilot competency certificate has expired.')
      else if ((expMs - nowMs) / 86_400_000 <= 60)
        warnings.push('Remote pilot competency certificate expires within 60 days; schedule renewal exam.')
    }
  }

  // 7. Specific Category Authorisation / STS / LUC & Altitude Check (Art. 5, Art. 12)
  const specificAuthorisationRequired = category === 'specific' || category === 'certified_required'
  if (specificAuthorisationRequired) {
    const ref = String(input.specificAuthorisationRef ?? '').trim()
    const expMs = input.specificAuthorisationExpiresAtIso ? Date.parse(input.specificAuthorisationExpiresAtIso) : Number.NaN
    if (!ref || !Number.isFinite(expMs) || expMs <= nowMs) {
      violations.push(`Reg. (EU) 2019/947 Art. 5 & Art. 12: Specific category operation (${soraEstimate?.recommendedPathway ?? 'SORA'}, SAIL ${soraEstimate?.sail ?? '?'}) requires a valid, unexpired LBA/NAA operational authorisation, STS declaration, or LUC reference.`)
    }
    if (ref && !soraEstimate?.recommendedPathway.startsWith('STS'))
      requireFacts('the authorisation sets its own ceiling', { specificAuthorisationMaxAglM: input.specificAuthorisationMaxAglM })
    const maxAllowedAgl = typeof input.specificAuthorisationMaxAglM === 'number' && Number.isFinite(input.specificAuthorisationMaxAglM)
      ? input.specificAuthorisationMaxAglM
      : 120
    if (input.plannedAltitudeAglM > maxAllowedAgl) {
      violations.push(`Planned altitude (${input.plannedAltitudeAglM} m AGL) exceeds authorised Specific category ceiling (${maxAllowedAgl} m AGL).`)
    }
  }
  else if (input.plannedAltitudeAglM > 120) {
    violations.push(`Reg. (EU) 2019/947 UAS.OPEN.010(2): Open category ceiling is 120 m AGL (planned: ${input.plannedAltitudeAglM} m AGL).`)
  }

  // 8. U-Space Airspace Authorisation (Reg. (EU) 2021/664 Art. 6)
  if (input.airspaceClass === 'uspace_airspace') {
    legalReferences.push('Implementing Reg. (EU) 2021/664 (U-Space Regulatory Framework)')
    if (!String(input.uspaceFlightAuthorisationId ?? '').trim()) {
      violations.push('Implementing Reg. (EU) 2021/664 Art. 6: flight inside U-Space airspace requires an active USSP UAS Flight Authorisation ID.')
    }
  }

  // 9. Mandatory Third-Party Aviation Liability Insurance (LuftVG §37 / §43 & Reg. (EC) 785/2004)
  const insMs = Date.parse(input.insuranceExpiresAtIso)
  if (!Number.isFinite(insMs) || insMs <= nowMs) {
    violations.push('LuftVG §43 / Reg. (EC) 785/2004: mandatory third-party aviation liability insurance is missing or expired.')
  }
  if (!Number.isFinite(input.liabilityCoverEur) || input.liabilityCoverEur < MIN_EU_AVIATION_LIABILITY_EUR) {
    violations.push(`LuftVG §37(1)(a) & Reg. (EC) 785/2004: aviation liability cover (${input.liabilityCoverEur} EUR) is below the statutory 750,000 SDR floor (${MIN_EU_AVIATION_LIABILITY_EUR} EUR for MTOM < 500 kg).`)
  }

  // 10. German LuftVO §21h(3) geographical zones, read at gesetze-im-internet.de/luftvo_2015/__21h.html on 2026-12-26
  if (input.insideNatureReserve)
    requireFacts('the flight is inside a nature reserve', { natureReserveExemptionGranted: input.natureReserveExemptionGranted })
  if (input.overResidentialProperty)
    requireFacts('the flight is over residential property', { residentialPropertyOwnerConsent: input.residentialPropertyOwnerConsent })
  if (input.distanceToAirfieldM < 1500 && !specificAuthorisationRequired) {
    violations.push(`LuftVO §21h(3) Nr. 1: operation within 1500 m of an airfield (${input.distanceToAirfieldM} m) requires explicit aviation authority/airfield clearance.`)
  }
  if (input.distanceToHospitalOrEmergencyM < 100) {
    violations.push(`LuftVO §21h(3) Nr. 10 / Nr. 11: operation within 100 m of a hospital or emergency response scene (${input.distanceToHospitalOrEmergencyM} m) is prohibited without the operator\'s or incident commander\'s consent, which this check does not take.`)
  }
  if (input.distanceToFederalHighwayOrRailM < 100) {
    const lateralClearanceOk = input.distanceToFederalHighwayOrRailM > 10 && input.distanceToFederalHighwayOrRailM > input.plannedAltitudeAglM && input.mtomKg < 25
    if (!lateralClearanceOk) {
      violations.push(`LuftVO §21h(3) Nr. 5: operation within 100 m of a federal highway, railway, or federal waterway (${input.distanceToFederalHighwayOrRailM} m) breaches the statutory setback and 1:1 lateral rule (more than 10 m lateral, altitude below the lateral distance).`)
    }
    else {
      warnings.push('LuftVO §21h(3) Nr. 5: operating within 100 m of transport infrastructure under the 1:1 lateral distance rule (never cross over the carriageway/track).')
    }
  }
  if (input.insideNatureReserve && !input.natureReserveExemptionGranted) {
    violations.push('LuftVO §21h(3) Nr. 6: UAS flight inside a Naturschutzgebiet / FFH / EU bird sanctuary requires explicit nature-conservation authority exemption.')
  }
  if (input.overResidentialProperty && !input.residentialPropertyOwnerConsent) {
    violations.push('LuftVO §21h(3) Nr. 7: flying over residential property (Wohngrundstück) requires explicit owner/occupier consent (or > 100 m AGL transit conditions where permitted).')
  }

  // 11. Aerial dropping / spraying cross-check (PflSchG §18)
  if (input.dropsMaterialOrSprays) {
    warnings.push('Payload release/spraying active: verify Pflanzenschutzgesetz §18 aerial exemption if applying plant-protection products (not required for seed or non-PPP granulars, but aviation Specific category rules still apply).')
  }

  const core = {
    compliant: violations.length === 0,
    category,
    requiredCertificate,
    remoteIdMandatory,
    geoAwarenessMandatory,
    specificAuthorisationRequired,
    soraEstimate,
    violations,
    warnings,
    legalReferences,
  }

  return {
    ...core,
    verdictSha256: sha256Hex(canonicalJson(core)),
  }
}
