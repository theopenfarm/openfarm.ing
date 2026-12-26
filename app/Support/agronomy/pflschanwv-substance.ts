import type { JkiDriftClass } from './pflschg-gate'
import { requireFacts } from '../assessment-refusal'
import { canonicalJson, sha256Hex } from '../security/privacy'
import { APPROVED_ACTIVES, BVL_ACTIVES_READ_ON, NATURE_AREA_BANNED_ACTIVES, NOT_APPROVED_ACTIVES, PROHIBITED_ACTIVES } from './plant-protection-actives'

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

/** One spelling per name: "Chlorthalonil" and "chlorothalonil", "Kupferhydroxid" and "copper hydroxide" stay apart, accents and hyphens do not. */
function spelling(name: string): string {
  return name.toLowerCase().replaceAll('ß', 'ss').normalize('NFD').replace(/\p{M}/gu, '').replace(/[^a-z0-9]+/g, ' ').trim()
}

function names(entries: readonly string[]): Set<string> {
  return new Set(entries.flatMap(entry => entry.split('|')).flatMap((name) => {
    const bracket = /\s*\(((?!vormals|formerly|CAS).*)\)$/.exec(name)
    return [name, name.replace(/\s*\(.*\)$/, ''), bracket?.[1] ?? ''].map(spelling)
  }).filter(Boolean))
}

const APPROVED = names(APPROVED_ACTIVES)
const BANNED = names([...PROHIBITED_ACTIVES, ...NOT_APPROVED_ACTIVES])
const NATURE_AREA_BANNED = names(NATURE_AREA_BANNED_ACTIVES)

/** Salts and esters a label adds to the substance's own name. */
const SALT_OR_ESTER = /(?: (?:isopropyl\w*|dimethyl\w*|trimethyl\w*|monoethanol\w*|diglycol\w*|ethylhexyl\w*|2|ammonium|kalium|potassium|natrium|sodium|amine?|ipa|dma|salz|salt|chlorid|chloride|dibromid|dibromide|dichlorid|dichloride|methyl|ethyl|butyl|propargyl|mexyl|meptyl|ester|al|aluminium|hydrochlorid|hydrochloride))+$/

/** The substance as the BVL knows it, whether named in German or English and with or without its salt. */
export function readActiveSubstance(name: string): { key: string, status: 'approved' | 'prohibited' | 'unknown' } {
  const full = spelling(name)
  const base = full.replace(SALT_OR_ESTER, '')
  // The full name first: chlorpyrifos-methyl and glyphosate-trimesium are substances of their own.
  for (const key of new Set([full, base])) {
    if (BANNED.has(key))
      return { key, status: 'prohibited' }
    if (APPROVED.has(key))
      return { key, status: 'approved' }
  }
  return { key: base, status: 'unknown' }
}

export interface SubstanceBanAndNtInput {
  activeSubstance: string
  /** Optional glyphosate use context (checked against German PflSchAnwV §3b). */
  glyphosatePurpose?: GlyphosatePurpose
  inWaterOrSpringProtectionArea: boolean
  inCoreNatureProtectedArea: boolean
  /** Decides in a nature area (PflSchAnwV §4(1)): a herbicide, or an insecticide marked B1 to B3 or NN 410. */
  herbicideOrBeeHazardousInsecticide?: boolean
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
  /** `unknown`: not on the BVL's list under this name, so nothing is permitted on this answer. */
  substanceStatus: 'allowed' | 'restricted_conditions_met' | 'prohibited' | 'unknown'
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

  const substance = readActiveSubstance(input.activeSubstance)
  let substanceStatus: SubstanceBanAndNtVerdict['substanceStatus'] = 'allowed'

  // 1. EU approval and German PflSchAnwV Annex 1 total prohibition
  if (substance.status === 'prohibited') {
    substanceStatus = 'prohibited'
    violations.push(`Reg. (EC) 1107/2009 / PflSchAnwV Annex 1: active substance "${input.activeSubstance}" is not approved / prohibited in Germany and the EU.`)
  }
  else if (substance.status === 'unknown') {
    substanceStatus = 'unknown'
    violations.push(`"${input.activeSubstance}" is not on the BVL list of active substances (${BVL_ACTIVES_READ_ON}) under this name, so its status is unknown. Give the substance as the label names it, one at a time, and check it with the BVL.`)
  }
  else {
    warnings.push(`Approved in the EU as of ${BVL_ACTIVES_READ_ON}. Check the current state, and that the product itself is authorised for this use.`)
  }

  // 2. German PflSchAnwV §3b Glyphosate strict restrictions
  if (substance.key === 'glyphosat' || substance.key === 'glyphosate') {
    substanceStatus = 'restricted_conditions_met'
    const purpose = input.glyphosatePurpose ?? 'none'
    if (purpose === 'pre_harvest_desiccation') {
      substanceStatus = 'prohibited'
      violations.push('PflSchAnwV §3b(5): pre-harvest glyphosate desiccation (Sikkation / Spätanwendung vor der Ernte) is strictly prohibited in Germany.')
    }
    if (purpose === 'routine_ploughed_arable_broadcast' || purpose === 'none') {
      substanceStatus = 'prohibited'
      violations.push('PflSchAnwV §3b(2)-(3): broadcast glyphosate on arable land is prohibited unless limited to perennial weeds, erosion-prone no-till (KWasser), or non-winter-killed catch crops where mechanical alternatives are infeasible.')
    }
    if (input.inWaterOrSpringProtectionArea) {
      substanceStatus = 'prohibited'
      violations.push('PflSchAnwV §3b(5): glyphosate application is prohibited in water protection areas (Wasserschutzgebiete) and healing-spring protection zones.')
    }
  }
  if (input.inCoreNatureProtectedArea) {
    if (NATURE_AREA_BANNED.has(substance.key)) {
      substanceStatus = 'prohibited'
      violations.push(`PflSchAnwV §4(1): ${substance.key} application is prohibited in nature reserves (NSG), national parks, and FFH core habitats.`)
    }
    else {
      requireFacts('the parcel lies in a nature protection area (PflSchAnwV §4)', { herbicideOrBeeHazardousInsecticide: input.herbicideOrBeeHazardousInsecticide })
      if (input.herbicideOrBeeHazardousInsecticide)
        violations.push('PflSchAnwV §4(1): herbicides and insecticides marked B1 to B3 or NN 410 are prohibited in nature protection areas.')
      warnings.push('Parcel lies in a nature protection area: check the area\'s own ordinance and state rules before spraying.')
    }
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
  if (!permitted && substanceStatus !== 'unknown')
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
