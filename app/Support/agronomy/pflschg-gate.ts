import { requireFacts } from '../assessment-refusal'
import { canonicalJson, sha256Hex } from '../security/privacy'
import { BVL_REG_NO_RE } from './spray-compliance'

/**
 * Comprehensive German Pflanzenschutzgesetz (PflSchG), PflSchAnwV, PflSchGerätV,
 * EU Reg. (EC) 1107/2009, Directive 2009/128/EC (SUD), and Implementing Reg.
 * (EU) 2023/564 Pre-Application Legal Gate.
 *
 * Verifies every statutory pre-condition before a plant-protection pass:
 * 1. Operator Sachkundenachweis (PflSchG §9) + mandatory 3-year Fortbildung (§9(4))
 * 2. Sprayer periodic inspection sticker (PflSchG §16 / PflSchGerätV, 6 half-years)
 * 3. BVL product authorisation & 18-month use-up grace period (PflSchG §12(5) / Reg. 1107/2009 Art. 46)
 * 4. BVL label Auflagen: NW aquatic & slope runoff, NT JKI drift-reduction nozzles, NG groundwater, SB PPE
 * 5. Integrated Pest Management (IPM) threshold verification (Dir. 2009/128/EC Art. 14 / PflSchG §3)
 * 6. Sealed/non-agricultural surfaces (PflSchG §12(2)) & protected areas (PflSchAnwV §4)
 * 7. Aerial application derogation (PflSchG §18: steep vineyard/forestry, >= 48 h notice, permit)
 * 8. Reg. (EU) 2023/564 electronic record readiness (EPPO, FLIK/coords, BBCH, 30-day rule)
 */

export const JKI_DRIFT_CLASSES = [0, 50, 75, 90] as const
export type JkiDriftClass = typeof JKI_DRIFT_CLASSES[number]

export const APPLICATION_PLATFORMS = ['tractor_boom', 'orchard_airblast', 'ground_rover_jki', 'aerial_drone'] as const
export type ApplicationPlatform = typeof APPLICATION_PLATFORMS[number]

export const AERIAL_TERRAINS = ['none', 'steep_vineyard', 'forestry_crown', 'other'] as const
export type AerialTerrain = typeof AERIAL_TERRAINS[number]

export interface PflSchGGateInput {
  /** Operator Sachkundenachweis ID (PflSchG §9). */
  operatorSachkundeId: string
  /** Date of operator's most recent 4-hour Fortbildung continuing-education certificate (PflSchG §9(4), valid 3 years). */
  lastFortbildungDateIso: string
  /** Application equipment periodic inspection expiry date (PflSchG §16 / PflSchGerätV 6-semester sticker). */
  sprayerInspectionExpiresAtIso: string
  applicationPlatform: ApplicationPlatform
  /** German BVL registration number (format XXXXXX-XX). */
  bvlRegistrationNo: string
  productName: string
  /** Active BVL authorisation expiry date. */
  productAuthorisationExpiresAtIso: string
  /** True if the product was revoked with immediate ban for human/environmental health (zero Aufbrauchfrist). */
  revokedImmediateBan: boolean
  /** Optional statutory use-up deadline (Aufbrauchfrist, max 18 months after expiry under PflSchG §12(5) / Art. 46). */
  useUpDeadlineIso?: string
  /** Required JKI drift-reduction nozzle class from product NT/NW Auflage (0, 50, 75, 90 %). */
  requiredJkiDriftClassPct: JkiDriftClass
  /** Installed JKI-listed drift-reduction nozzle class on the machine (0, 50, 75, 90 %). */
  installedJkiDriftClassPct: JkiDriftClass
  /** Required aquatic buffer from BVL NW Auflage (m), minimum 10 m (5 m with permanent green strip per PflSchAnwV §4a). */
  requiredWaterwayBufferM: number
  /** Actual measured distance from treated zone to top of bank (m). */
  actualWaterwayDistanceM: number
  /** Permanent closed green cover strip along water (reduces statutory §4a floor from 10 m to 5 m). */
  permanentGreenStripAlongWater?: boolean
  /** Field slope toward surface water (%). Above 2 % triggers NW701/NW706 20 m vegetated runoff strip check. */
  slopeTowardWaterPercent: number
  vegetatedRunoffStripM?: number
  /** Whether the label carries the NW800 drainage restriction; then the parcel's drains have to be known. */
  productCarriesNw800DrainageBan: boolean
  parcelTileDrained?: boolean
  /** Whether the label carries an NG groundwater restriction; then the parcel's groundwater zone has to be known. */
  productCarriesNgGroundwaterBan: boolean
  inGroundwaterSensitivityZone?: boolean
  /** Operator PPE confirmed against BVL SB-Auflagen (gloves, protective suit, visor/respirator). */
  operatorPpeVerified: boolean
  /** IPM economic threshold / scouting documented before chemical intervention (Dir. 2009/128/EC Art. 14). */
  ipmThresholdVerified: boolean
  nonChemicalAlternativesEvaluated: boolean
  /** Sealed/non-agricultural surface (PflSchG §12(2)) & protected area (PflSchAnwV §4). */
  sealedOrNonAgriculturalSurface: boolean
  nonAgriculturalExemptionRef?: string
  inPflSchAnwVProtectedArea: boolean
  protectedAreaExemptionRef?: string
  /** Aerial derogation parameters (PflSchG §18). */
  aerialExemptionRef?: string
  aerialExemptionExpiresAtIso?: string
  aerialTerrain?: AerialTerrain
  aerialAdvanceNoticeHours?: number
  /** Reg. (EU) 2023/564 electronic record readiness fields. */
  cropEppoCode: string
  iacsParcelOrCoords: string
  bbchStage?: number
  evaluatedAtIso?: string
}

export interface PflSchGGateVerdict {
  permitted: boolean
  status: 'cleared' | 'cleared_with_warnings' | 'blocked'
  authorisationState: 'active' | 'grace_use_up_period' | 'expired_or_revoked'
  fortbildungValidUntilIso: string | null
  electronicRecordReady2026: boolean
  electronicTransferDeadlineDays: 30
  violations: string[]
  warnings: string[]
  legalReferences: string[]
  verdictSha256: string
}

const THREE_YEARS_MS = (3 * 365 + 1) * 86_400_000

export function evaluatePflSchGGate(input: PflSchGGateInput): PflSchGGateVerdict {
  if (input.productCarriesNw800DrainageBan)
    requireFacts('the label carries NW800', { parcelTileDrained: input.parcelTileDrained })
  if (input.productCarriesNgGroundwaterBan)
    requireFacts('the label carries an NG groundwater condition', { inGroundwaterSensitivityZone: input.inGroundwaterSensitivityZone })
  const violations: string[] = []
  const warnings: string[] = []
  const legalReferences = [
    'Reg. (EC) 1107/2009 (Plant Protection Products & Art. 46/67)',
    'Directive 2009/128/EC (Sustainable Use of Pesticides & Art. 14 IPM)',
    'Implementing Reg. (EU) 2023/564 (Electronic PPP Records & 30-Day Rule)',
    'PflSchG §§ 3, 9, 11, 12, 16, 18 & PflSchAnwV §§ 4, 4a & PflSchGerätV',
  ]

  const nowMs = input.evaluatedAtIso ? Date.parse(input.evaluatedAtIso) : Date.now()
  if (!Number.isFinite(nowMs))
    violations.push('Unreadable evaluation timestamp: plant-protection gate blocked fail-closed.')

  // 1. Operator Sachkundenachweis & 3-year Fortbildung (PflSchG §9 & §9(4))
  if (!input.operatorSachkundeId.trim() || input.operatorSachkundeId.trim().length < 4) {
    violations.push('PflSchG §9(1): valid operator Sachkundenachweis ID is mandatory for professional plant protection.')
  }
  const fortMs = Date.parse(input.lastFortbildungDateIso)
  let fortbildungValidUntilIso: string | null = null
  if (!Number.isFinite(fortMs) || fortMs > nowMs) {
    violations.push('PflSchG §9(4): last Sachkunde continuing-education (Fortbildung) date is unreadable or in the future.')
  }
  else {
    const validUntilMs = fortMs + THREE_YEARS_MS
    fortbildungValidUntilIso = new Date(validUntilMs).toISOString().slice(0, 10)
    const daysLeft = Math.floor((validUntilMs - nowMs) / 86_400_000)
    if (validUntilMs < nowMs) {
      violations.push(`PflSchG §9(4): mandatory 3-year Sachkunde Fortbildung expired on ${fortbildungValidUntilIso}; complete a recognised 4-hour course before spraying.`)
    }
    else if (daysLeft <= 90) {
      warnings.push(`PflSchG §9(4): Sachkunde Fortbildung expires in ${daysLeft} day(s) (${fortbildungValidUntilIso}).`)
    }
  }

  // 2. Application Equipment Periodic Inspection (PflSchG §16 / PflSchGerätV)
  const inspMs = Date.parse(input.sprayerInspectionExpiresAtIso)
  if (!Number.isFinite(inspMs)) {
    violations.push('PflSchG §16 / PflSchGerätV: sprayer inspection sticker expiry date is unreadable.')
  }
  else if (inspMs <= nowMs) {
    violations.push('PflSchG §16 / PflSchGerätV §3: periodic sprayer inspection (Gerätekontrolle) sticker has expired; equipment may not be operated.')
  }
  else if ((inspMs - nowMs) / 86_400_000 <= 60) {
    warnings.push(`PflSchGerätV: periodic sprayer inspection expires within ${Math.floor((inspMs - nowMs) / 86_400_000)} day(s).`)
  }

  // 3. BVL Product Authorisation & Statutory Use-Up Period (Reg. (EC) 1107/2009 Art. 28/46 & PflSchG §12(5))
  const regNo = input.bvlRegistrationNo.trim()
  if (!BVL_REG_NO_RE.test(regNo)) {
    violations.push(`PflSchG §12 / Reg. (EU) 2023/564: BVL authorisation number "${regNo}" does not match German 6+2 format (XXXXXX-XX).`)
  }
  const authExpMs = Date.parse(input.productAuthorisationExpiresAtIso)
  let authorisationState: PflSchGGateVerdict['authorisationState'] = 'expired_or_revoked'
  if (input.revokedImmediateBan) {
    authorisationState = 'expired_or_revoked'
    violations.push(`Reg. (EC) 1107/2009 Art. 46 / PflSchG §12(5): "${input.productName}" (${regNo}) is revoked with immediate ban; zero use-up grace period applies.`)
  }
  else if (!Number.isFinite(authExpMs)) {
    violations.push('BVL product authorisation expiry date is unreadable.')
  }
  else if (authExpMs >= nowMs) {
    authorisationState = 'active'
  }
  else {
    const useUpMs = input.useUpDeadlineIso ? Date.parse(input.useUpDeadlineIso) : Number.NaN
    const latestUseUp = new Date(authExpMs)
    latestUseUp.setUTCMonth(latestUseUp.getUTCMonth() + 18)
    if (Number.isFinite(useUpMs) && useUpMs >= nowMs && useUpMs <= latestUseUp.getTime()) {
      authorisationState = 'grace_use_up_period'
      warnings.push(`PflSchG §12(5): product is in its statutory Aufbrauchfrist (use-up period until ${new Date(useUpMs).toISOString().slice(0, 10)}); remaining stock must be disposed of as hazardous waste afterwards.`)
    }
    else {
      authorisationState = 'expired_or_revoked'
      violations.push(`Reg. (EC) 1107/2009 Art. 28 / PflSchG §12(5): BVL authorisation for "${input.productName}" (${regNo}) expired and no valid Aufbrauchfrist applies.`)
    }
  }

  // 4. BVL Label Auflagen (NT drift-reduction nozzles, NW aquatic/slope/drainage, NG groundwater, SB PPE)
  if (input.installedJkiDriftClassPct < input.requiredJkiDriftClassPct) {
    violations.push(`BVL NT/NW Auflage: installed JKI drift-reduction nozzle class (${input.installedJkiDriftClassPct}%) is below required ${input.requiredJkiDriftClassPct}%.`)
  }
  const statutoryBankFloorM = input.permanentGreenStripAlongWater ? 5 : 10
  const effectiveWaterBufferM = Math.max(statutoryBankFloorM, input.requiredWaterwayBufferM)
  if (input.actualWaterwayDistanceM < effectiveWaterBufferM) {
    violations.push(`PflSchAnwV §4a / BVL NW Auflage: waterway distance (${input.actualWaterwayDistanceM} m) is below required ${effectiveWaterBufferM} m buffer.`)
  }
  if (input.slopeTowardWaterPercent > 2 && (input.vegetatedRunoffStripM ?? 0) < 20) {
    violations.push(`BVL NW701/NW706 slope runoff guard: parcel slope toward water is ${input.slopeTowardWaterPercent}% (> 2%) without a 20 m vegetated filter strip (recorded: ${input.vegetatedRunoffStripM ?? 0} m).`)
  }
  if (input.parcelTileDrained && input.productCarriesNw800DrainageBan) {
    violations.push('BVL NW800 Auflage: application prohibited on tile-drained parcels (drainage runoff hazard).')
  }
  if (input.inGroundwaterSensitivityZone && input.productCarriesNgGroundwaterBan) {
    violations.push('BVL NG Auflage: application prohibited on groundwater/karst-sensitive soils.')
  }
  if (!input.operatorPpeVerified) {
    violations.push('BVL SB Auflage / GefStoffV: operator PPE compliance (gloves, protective suit, eye/respiratory protection) must be confirmed before mixing and spraying.')
  }

  // 5. Integrated Pest Management (Directive 2009/128/EC Art. 14 & PflSchG §3)
  if (!input.ipmThresholdVerified) {
    violations.push('Directive 2009/128/EC Art. 14 / PflSchG §3: scouting or economic damage threshold (Schadensschwelle) must be verified before chemical intervention.')
  }
  if (!input.nonChemicalAlternativesEvaluated) {
    warnings.push('Directive 2009/128/EC Annex III: document why non-chemical mechanical, biological, or cultural alternatives were insufficient.')
  }

  // 6. Sealed/non-agricultural surfaces (PflSchG §12(2)) & protected areas (PflSchAnwV §4)
  if (input.sealedOrNonAgriculturalSurface && !String(input.nonAgriculturalExemptionRef ?? '').trim()) {
    violations.push('PflSchG §12(2): applying plant-protection products on sealed or non-agricultural surfaces (yards, paths, roads, gravel) is prohibited without an explicit authority exemption.')
  }
  if (input.inPflSchAnwVProtectedArea && !String(input.protectedAreaExemptionRef ?? '').trim()) {
    violations.push('PflSchAnwV §4: application inside a designated nature or water protection area (NSG, Nationalpark, FFH, WSG Zone I/II) is prohibited without written exemption.')
  }

  // 7. Aerial Application Derogation (PflSchG §18)
  if (input.applicationPlatform === 'aerial_drone') {
    const ref = String(input.aerialExemptionRef ?? '').trim()
    const expMs = input.aerialExemptionExpiresAtIso ? Date.parse(input.aerialExemptionExpiresAtIso) : Number.NaN
    if (!ref || !Number.isFinite(expMs) || expMs <= nowMs) {
      violations.push('PflSchG §18(1)-(2): aerial application of plant-protection products is prohibited without a valid, unexpired state authority derogation.')
    }
    if (input.aerialTerrain !== 'steep_vineyard' && input.aerialTerrain !== 'forestry_crown') {
      violations.push('PflSchG §18(2): aerial PPP derogations in Germany are restricted to steep-slope viticulture (Steillagenweinbau) or forestry crowns.')
    }
    if (typeof input.aerialAdvanceNoticeHours !== 'number' || !Number.isFinite(input.aerialAdvanceNoticeHours) || input.aerialAdvanceNoticeHours < 48) {
      violations.push('PflSchG §18(3): aerial PPP application requires at least 48 hours advance notification to the responsible authority and affected neighbours.')
    }
  }

  // 8. Reg. (EU) 2023/564 Electronic Record Readiness
  const eppoOk = /^[A-Z0-9]{5,6}$/.test(input.cropEppoCode.trim().toUpperCase())
  const locOk = input.iacsParcelOrCoords.trim().length >= 3
  const electronicRecordReady2026 = eppoOk && locOk && BVL_REG_NO_RE.test(regNo)
  if (!eppoOk)
    violations.push('Implementing Reg. (EU) 2023/564 Annex: crop EPPO code must be 5-6 alphanumeric characters (e.g. TRZAW).')
  if (!locOk)
    violations.push('Implementing Reg. (EU) 2023/564 Annex: treated parcel FLIK/IACS ID or WGS84 coordinates are required.')

  const permitted = violations.length === 0
  const status: PflSchGGateVerdict['status'] = !permitted ? 'blocked' : warnings.length > 0 ? 'cleared_with_warnings' : 'cleared'

  const core = {
    permitted,
    status,
    authorisationState,
    fortbildungValidUntilIso,
    electronicRecordReady2026,
    electronicTransferDeadlineDays: 30 as const,
    violations,
    warnings,
    legalReferences,
  }

  return {
    ...core,
    verdictSha256: sha256Hex(canonicalJson(core)),
  }
}
