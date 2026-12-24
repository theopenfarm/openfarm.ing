import type { JkiDriftClass } from './pflschg-gate'
import { canonicalJson, sha256Hex } from '../security/privacy'

/**
 * German Pflanzenschutz-Anwendungsverordnung (PflSchAnwV) Active-Substance
 * Prohibitions, Glyphosate §3b Restrictions, and BVL NT101-NT109 Terrestrial
 * Non-Target Organism Edge-Structure Buffer Matrix.
 */

export const NT_CONDITION_CODES = ['none', 'NT101', 'NT102', 'NT103', 'NT108', 'NT109'] as const
export type NtConditionCode = typeof NT_CONDITION_CODES[number]

export const GLYPHOSATE_PURPOSES = [
  'none',
  'pre_harvest_desiccation',
  'perennial_weed_spot_or_stubble',
  'erosion_kwasser_no_till',
  'catch_crop_termination_frost_tolerant',
  'routine_ploughed_arable_broadcast',
] as const
export type GlyphosatePurpose = typeof GLYPHOSATE_PURPOSES[number]

/** Active substances prohibited across the EU or under German PflSchAnwV Annex 1. */
const EU_DE_BANNED_ACTIVES = new Set([
  'chlorpyrifos',
  'chlorpyrifos-methyl',
  'thiamethoxam',
  'clothianidin',
  'imidacloprid',
  'paraquat',
  'atrazine',
  'diuron',
  's-metolachlor',
  'mancozeb',
  'thiacloprid',
  'chlorothalonil',
  'diquat',
  'fipronil',
])

export interface SubstanceBanAndNtInput {
  activeSubstance: string
  /** Optional glyphosate use context (checked against German PflSchAnwV §3b). */
  glyphosatePurpose?: GlyphosatePurpose
  inWaterOrSpringProtectionArea: boolean
  inCoreNatureProtectedArea: boolean
  /** BVL terrestrial non-target plant/arthropod condition code (NT101-NT109). */
  ntConditionCode: NtConditionCode
  /** Distance from treated edge to adjacent hedge, field margin (Saumstruktur), or small biotope (m). */
  distanceToTerrestrialEdgeStructureM: number
  /** Installed JKI drift-reduction nozzle class (0, 50, 75, 90 %). */
  installedJkiDriftClassPct: JkiDriftClass
  /** True when the municipality meets the regional Kleinstrukturenverzeichnis structural adequacy threshold. */
  municipalityMeetsKleinstrukturenThreshold?: boolean
}

export interface SubstanceBanAndNtVerdict {
  standard: 'DE-PflSchAnwV-NT-Matrix-v1'
  permitted: boolean
  substanceStatus: 'allowed' | 'restricted_conditions_met' | 'prohibited'
  requiredTerrestrialNozzleClassPct: JkiDriftClass
  requiredZeroSprayEdgeBandM: number
  violations: string[]
  warnings: string[]
  legalReferences: string[]
  verdictSha256: string
}

/** Required JKI drift-reduction class in the 20 m edge band for each BVL NT code. */
const NT_REQUIRED_DRIFT: Record<NtConditionCode, { nozzlePct: JkiDriftClass, zeroSprayM: number }> = {
  none: { nozzlePct: 0, zeroSprayM: 0 },
  NT101: { nozzlePct: 50, zeroSprayM: 0 },
  NT102: { nozzlePct: 75, zeroSprayM: 0 },
  NT103: { nozzlePct: 90, zeroSprayM: 0 },
  NT108: { nozzlePct: 75, zeroSprayM: 5 },
  NT109: { nozzlePct: 90, zeroSprayM: 5 },
}

export function evaluateSubstanceBanAndNtMatrix(input: SubstanceBanAndNtInput): SubstanceBanAndNtVerdict {
  const violations: string[] = []
  const warnings: string[] = []
  const legalReferences = [
    'Pflanzenschutz-Anwendungsverordnung (PflSchAnwV) §§ 1-4 & §3b (Glyphosate)',
    'Reg. (EC) 1107/2009 (EU Active Substance Approval Status)',
    'BVL NT101-NT109 Terrestrial Non-Target Organism Buffer & JKI Drift Matrix',
  ]

  const normActive = input.activeSubstance.trim().toLowerCase()
  let substanceStatus: SubstanceBanAndNtVerdict['substanceStatus'] = 'allowed'

  // 1. EU / German PflSchAnwV Annex 1 total prohibition check
  if (EU_DE_BANNED_ACTIVES.has(normActive)) {
    substanceStatus = 'prohibited'
    violations.push(`Reg. (EC) 1107/2009 / PflSchAnwV Annex 1: active substance "${input.activeSubstance}" is not approved / prohibited in Germany and the EU.`)
  }

  // 2. German PflSchAnwV §3b Glyphosate strict restrictions
  if (normActive === 'glyphosate' || normActive === 'glyphosat') {
    substanceStatus = 'restricted_conditions_met'
    const purpose = input.glyphosatePurpose ?? 'none'
    if (purpose === 'pre_harvest_desiccation') {
      substanceStatus = 'prohibited'
      violations.push('PflSchAnwV §3b(2): pre-harvest glyphosate desiccation (Sikkation / Spätanwendung vor der Ernte) is strictly prohibited in Germany.')
    }
    if (purpose === 'routine_ploughed_arable_broadcast' || purpose === 'none') {
      substanceStatus = 'prohibited'
      violations.push('PflSchAnwV §3b(1): broadcast glyphosate on arable land is prohibited unless limited to perennial weeds, erosion-prone no-till (KWasser), or non-winter-killed catch crops where mechanical alternatives are infeasible.')
    }
    if (input.inWaterOrSpringProtectionArea) {
      substanceStatus = 'prohibited'
      violations.push('PflSchAnwV §3b(4): glyphosate application is prohibited in water protection areas (Wasserschutzgebiete) and healing-spring protection zones.')
    }
    if (input.inCoreNatureProtectedArea) {
      substanceStatus = 'prohibited'
      violations.push('PflSchAnwV §4(1): glyphosate application is prohibited in nature reserves (NSG), national parks, and FFH core habitats.')
    }
  }
  else if (input.inCoreNatureProtectedArea) {
    warnings.push('Parcel lies in a nature protection area: verify PflSchAnwV §4 substance exemptions and state authority consent before spraying.')
  }

  // 3. BVL NT101-NT109 Terrestrial Non-Target Edge-Structure Buffer Matrix
  const ntRule = NT_REQUIRED_DRIFT[input.ntConditionCode]
  const requiredTerrestrialNozzleClassPct = ntRule.nozzlePct
  const requiredZeroSprayEdgeBandM = ntRule.zeroSprayM

  if (input.ntConditionCode !== 'none') {
    const inside20mBand = input.distanceToTerrestrialEdgeStructureM < 20
    if (inside20mBand) {
      if (input.distanceToTerrestrialEdgeStructureM < requiredZeroSprayEdgeBandM) {
        violations.push(`BVL ${input.ntConditionCode}: distance to hedge/margin (${input.distanceToTerrestrialEdgeStructureM} m) breaches mandatory ${requiredZeroSprayEdgeBandM} m zero-spray terrestrial buffer strip.`)
      }
      if (input.installedJkiDriftClassPct < requiredTerrestrialNozzleClassPct) {
        violations.push(`BVL ${input.ntConditionCode}: within 20 m of a terrestrial edge structure, installed JKI drift-reduction nozzles (${input.installedJkiDriftClassPct}%) fail the required ${requiredTerrestrialNozzleClassPct}% class.`)
      }
    }
    if (input.municipalityMeetsKleinstrukturenThreshold === false && inside20mBand) {
      warnings.push('Municipality is below the JKI Kleinstrukturenverzeichnis structural threshold: strict edge-structure NT buffer applies even along narrow field borders.')
    }
  }

  const permitted = violations.length === 0
  if (!permitted && substanceStatus !== 'prohibited')
    substanceStatus = 'prohibited'

  const core = {
    standard: 'DE-PflSchAnwV-NT-Matrix-v1' as const,
    activeSubstance: input.activeSubstance.trim().slice(0, 80),
    permitted,
    substanceStatus,
    requiredTerrestrialNozzleClassPct,
    requiredZeroSprayEdgeBandM,
    violations,
    warnings,
    legalReferences,
  }

  return {
    ...core,
    verdictSha256: sha256Hex(canonicalJson(core)),
  }
}
