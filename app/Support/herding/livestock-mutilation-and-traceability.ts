import { requireFacts } from '../assessment-refusal'
import { canonicalJson, sha256Hex } from '../security/privacy'

/**
 * German TierSchG §§ 4c, 5, 6 Non-Therapeutic Mutilation & Anaesthesia Gate,
 * TierSchNutztV §11 Calf Day-1 Water / Day-8 Roughage / Iron-Haemoglobin Rules,
 * and ViehVerkV §§ 27, 29 / Reg. (EU) 2016/429 (AHL) 7-Day HIT-Datenbank Traceability.
 */

export type LivestockProcedureType
  = | 'none'
    | 'piglet_castration'
    | 'calf_disbudding_or_dehorning'
    | 'lamb_tail_docking'
    | 'laying_hen_beak_trimming'
    | 'male_chick_culling'

export interface MutilationAndTraceabilityInput {
  species: 'cattle' | 'swine' | 'sheep_goat' | 'poultry'
  procedure: LivestockProcedureType
  /** True when effective anaesthesia + post-operative analgesia are administered per TierSchG §5. */
  anaesthesiaAndAnalgesiaVerified: boolean
  /** True when performed by a veterinarian or certified specialist (e.g. isoflurane Sachkunde for piglets). */
  licensedVetOrCertifiedOperator: boolean
  /** Required for cattle: calves (up to six months) are kept. Water and roughage are then required too. */
  calvesKept?: boolean
  calfFreeWaterFromDay1?: boolean
  calfRoughageFromDay8?: boolean
  /** Average of the group. Left out, the iron supply is reported as not assessed. */
  calfHemoglobinMmolPerL?: number
  /** ViehVerkV / EU AHL 2016/429 traceability: ear tags are required for cattle, the movement report for all but poultry. */
  earTagsAppliedWithin7Days?: boolean
  hitDatabaseReportedWithin7Days?: boolean
  livestockRegisterBestandsregisterCurrent: boolean
}

export interface MutilationAndTraceabilityVerdict {
  standard: 'DE-TierSchG-4c-5-6-ViehVerkV-EU-2016-429-v1'
  /** Null when nothing is wrong so far and something in `notAssessed` is still open. */
  compliant: boolean | null
  notAssessed: string[]
  violations: string[]
  warnings: string[]
  legalReferences: string[]
  certificateSha256: string
}

export function evaluateMutilationAndTraceability(input: MutilationAndTraceabilityInput): MutilationAndTraceabilityVerdict {
  const violations: string[] = []
  const warnings: string[] = []
  const notAssessed: string[] = []
  const legalReferences = [
    'TierSchG §4c (Prohibition of Male Chick Culling Since 2022)',
    'TierSchG §5 & §6 (Mandatory Anaesthesia/Analgesia & Prohibition of Non-Therapeutic Amputations)',
    'TierSchNutztV §11 (Calf Day-1 Free Water, Day-8 Roughage & >= 6.0 mmol/L Haemoglobin)',
    'ViehVerkV §§ 27, 29 & Reg. (EU) 2016/429 (7-Day Ear-Tagging, HIT-Datenbank Reporting & Bestandsregister)',
  ]

  if (input.procedure === 'male_chick_culling') {
    violations.push('TierSchG §4c: killing male chicks of laying-hen lines is strictly prohibited in Germany; use in-ovo sexing or Bruderhahn rearing.')
  }
  else if (input.procedure === 'laying_hen_beak_trimming') {
    violations.push('TierSchG §6: routine beak trimming of laying hens is prohibited in Germany; maintain intact-beak management and enrichment.')
  }
  else if (input.procedure === 'piglet_castration') {
    if (!input.anaesthesiaAndAnalgesiaVerified || !input.licensedVetOrCertifiedOperator) {
      violations.push('TierSchG §5(3) Nr. 1a: surgical castration of male piglets without effective anaesthesia (e.g. certified isoflurane/vet injection) and analgesia is illegal since 2021.')
    }
  }
  else if (input.procedure === 'calf_disbudding_or_dehorning') {
    if (!input.anaesthesiaAndAnalgesiaVerified) {
      violations.push('TierSchG §5 & §6: calf disbudding/dehorning requires verified sedation/local anaesthesia and post-operative analgesia; consider polled genetics.')
    }
    if (!input.licensedVetOrCertifiedOperator) {
      violations.push('TierSchG §5: disbudding/dehorning must be performed by a veterinarian or trained competent person under veterinary analgesia protocol.')
    }
  }
  else if (input.procedure === 'lamb_tail_docking') {
    if (!input.anaesthesiaAndAnalgesiaVerified) {
      violations.push('TierSchG §5 & §6: routine lamb tail-docking without documented veterinary necessity and pain management is prohibited.')
    }
  }

  if (input.species !== 'poultry')
    requireFacts('movements of these animals are reported', { hitDatabaseReportedWithin7Days: input.hitDatabaseReportedWithin7Days })
  if (input.species === 'cattle') {
    requireFacts('the animals are cattle', { earTagsAppliedWithin7Days: input.earTagsAppliedWithin7Days, calvesKept: input.calvesKept })
    if (input.calvesKept) {
      requireFacts('calves are kept', { calfFreeWaterFromDay1: input.calfFreeWaterFromDay1, calfRoughageFromDay8: input.calfRoughageFromDay8 })
      if (input.calfHemoglobinMmolPerL === undefined)
        notAssessed.push('TierSchNutztV §11 Nr. 3: no haemoglobin figure was given, so the iron supply of the calves was not assessed (calfHemoglobinMmolPerL).')
    }
    if (input.calfFreeWaterFromDay1 === false) {
      violations.push('TierSchNutztV §11 Nr. 4: calves over two weeks old must have water at all times, and should have it from day 1 of life.')
    }
    if (input.calfRoughageFromDay8 === false) {
      violations.push('TierSchNutztV §11 Nr. 6: calves must receive structured fibrous roughage (hay/straw) from day 8 of life.')
    }
    if (input.calfHemoglobinMmolPerL !== undefined && input.calfHemoglobinMmolPerL < 6.0) {
      violations.push(`TierSchNutztV §11 Nr. 3: calf blood haemoglobin (${input.calfHemoglobinMmolPerL} mmol/L) is below the 6.0 mmol/L statutory iron-sufficiency floor.`)
    }
    if (input.earTagsAppliedWithin7Days === false) {
      violations.push('ViehVerkV §27: newborn calves must receive dual official ear tags within 7 days of birth.')
    }
    if (input.hitDatabaseReportedWithin7Days === false) {
      violations.push('ViehVerkV §29 / Reg. (EU) 2016/429: bovine births, movements, and deaths must be reported to HIT-Datenbank within 7 days.')
    }
  }
  else if (input.hitDatabaseReportedWithin7Days === false) {
    violations.push('ViehVerkV / Reg. (EU) 2016/429: mandatory HIT-Datenbank movement notification is overdue past the 7-day statutory window.')
  }

  if (!input.livestockRegisterBestandsregisterCurrent) {
    violations.push('ViehVerkV §32 / §37 / §42: holding livestock register (Bestandsregister) must be kept current and retained for at least 3 years.')
  }

  const core = {
    standard: 'DE-TierSchG-4c-5-6-ViehVerkV-EU-2016-429-v1' as const,
    species: input.species,
    procedure: input.procedure,
    compliant: violations.length > 0 ? false : notAssessed.length > 0 ? null : true,
    notAssessed,
    violations,
    warnings,
    legalReferences,
  }

  return {
    ...core,
    certificateSha256: sha256Hex(canonicalJson(core)),
  }
}
