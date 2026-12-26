import { requireFacts } from '../assessment-refusal'
import { canonicalJson, sha256Hex } from '../security/privacy'

/**
 * Comprehensive German Animal Welfare Act (Tierschutzgesetz - TierSchG §§ 1, 2,
 * 3, 5, 11, 17) & Farm Animal Keeping Ordinance (TierSchNutztV §§ 3-11) Audit Gate.
 *
 * Verifies statutory animal-welfare duties across daily care, keeper competence
 * (Sachkunde), mechanically ventilated barn alarm & backup power, prohibitions
 * on painful/fear-inducing handling (Elektrotreiber / shock devices), painful
 * procedure anaesthesia (§5, incl. piglet castration ban without anaesthesia),
 * commercial §11 permit, and TierSchNutztV calf housing and tethering rules.
 */

export const TIERSCHG_SPECIES = ['cattle', 'calves', 'sheep', 'goats', 'pigs', 'poultry', 'horses'] as const
export type TierSchGSpecies = typeof TIERSCHG_SPECIES[number]

export interface TierSchGAuditInput {
  species: TierSchGSpecies
  /** TierSchG §2 Nr. 3: keeper or responsible handler holds verified animal-husbandry competence (Sachkunde). */
  keeperSachkundeVerified: boolean
  /** TierSchNutztV §4(1) Nr. 1: physical/visual inspection of every animal performed at least once daily (twice for calves/barns). */
  dailyPhysicalInspectionDone: boolean
  /** TierSchNutztV §4(1) Nr. 3: sick or injured animals can be isolated in a bedded recovery pen and receive prompt vet care. */
  sickPenAndVetProtocolReady: boolean
  /** TierSchG §2 Nr. 1: continuous clean drinking water and species-appropriate nutrition verified. */
  waterAndFeedVerified: boolean
  /** True if animals are kept in a mechanically ventilated building (triggers TierSchNutztV §3(4) alarm + backup power mandate). */
  mechanicallyVentilatedBarn: boolean
  ventilationAlarmTestedWithin30Days?: boolean
  emergencyBackupPowerReady?: boolean
  /** TierSchG §3 Nr. 11: electric prods (Elektrotreiber), shock collars, or painful aversive devices in use (STRICTLY PROHIBITED). */
  electricProdsOrShockDevicesUsed: boolean
  /** True if automated drone herding or mechanical driving is active. */
  automatedHerdingActive: boolean
  humanAuthorisationAndAbortReady?: boolean
  /** TierSchG §11: commercial third-party animal-handling/herding service requires a valid Veterinäramt §11 permit. */
  commercialThirdPartyService: boolean
  section11PermitRef?: string
  section11PermitExpiresAtIso?: string
  /** TierSchG §5: painful procedures (piglet castration, dehorning, tail docking) planned or performed. */
  painfulProcedurePlanned: boolean
  anaesthesiaAndAnalgesiaProvided?: boolean
  /** Permanent tethering (Anbindehaltung) used on cattle/stock. */
  permanentTetheringUsed: boolean
  /** Required for calves (TierSchNutztV §§ 6, 9, 10, 11); weight and floor for calves in a group. */
  calfAgeWeeks?: number
  calfIndividualPenUsed?: boolean
  calfPenFloorAreaM2PerHead?: number
  calfLiveweightKg?: number
  calfVisualAndTactileContact?: boolean
  calfRoughageAndIronFromDay8?: boolean
  evaluatedAtIso?: string
}

export interface TierSchGAuditVerdict {
  compliant: boolean
  status: 'compliant' | 'compliant_with_warnings' | 'non_compliant'
  violations: string[]
  warnings: string[]
  legalReferences: string[]
  certificateSha256: string
}

function minCalfFloorM2(weightKg: number): number {
  if (weightKg <= 150) return 1.5
  if (weightKg <= 220) return 1.7
  return 1.8
}

export function evaluateTierSchGCompliance(input: TierSchGAuditInput): TierSchGAuditVerdict {
  const violations: string[] = []
  const warnings: string[] = []
  const legalReferences = [
    'Tierschutzgesetz (TierSchG) §§ 1, 2, 3, 5, 11, 17',
    'Tierschutz-Nutztierhaltungsverordnung (TierSchNutztV) §§ 3, 4, 6, 10, 11',
    'Council Directive 98/58/EC (Protection of Animals Kept for Farming Purposes)',
  ]

  const nowMs = input.evaluatedAtIso ? Date.parse(input.evaluatedAtIso) : Date.now()
  if (!Number.isFinite(nowMs))
    violations.push('Unreadable evaluation timestamp: TierSchG audit blocked fail-closed.')

  // 1. TierSchG §2 & TierSchNutztV §4 core husbandry duties
  if (!input.keeperSachkundeVerified) {
    violations.push('TierSchG §2 Nr. 3: keeper animal-husbandry competence (Sachkunde) is not verified.')
  }
  if (!input.dailyPhysicalInspectionDone) {
    violations.push('TierSchNutztV §4(1) Nr. 1: mandatory daily physical inspection of all animals has not been confirmed (twice daily for housed calves).')
  }
  if (!input.sickPenAndVetProtocolReady) {
    violations.push('TierSchNutztV §4(1) Nr. 3: separate recovery pen for sick/injured animals and veterinary care protocol must be in place.')
  }
  if (!input.waterAndFeedVerified) {
    violations.push('TierSchG §2 Nr. 1 / TierSchNutztV §4(1) Nr. 4: species-appropriate feed and clean water supply must be verified daily.')
  }

  // 2. Mechanically ventilated barns (TierSchNutztV §3(4))
  if (input.mechanicallyVentilatedBarn) {
    if (input.ventilationAlarmTestedWithin30Days !== true) {
      violations.push('TierSchNutztV §3(4): mechanically ventilated barns require an automatic failure alarm system that is tested regularly.')
    }
    if (input.emergencyBackupPowerReady !== true) {
      violations.push('TierSchNutztV §3(4): mechanically ventilated barns require an operational emergency backup power/ventilation system.')
    }
  }

  // 3. TierSchG §3 prohibitions (electric prods, unattended/forced driving)
  if (input.electricProdsOrShockDevicesUsed) {
    violations.push('TierSchG §3 Nr. 11: use of electric prods (Elektrotreiber), shock collars, or pain-inducing driving devices is strictly prohibited.')
  }
  if (input.automatedHerdingActive && input.humanAuthorisationAndAbortReady !== true) {
    violations.push('TierSchG §3 Nr. 1 & 1b: automated livestock herding requires explicit human pre-launch authorisation, welfare envelope enforcement, and live immediate abort capability.')
  }

  // 4. TierSchG §11 commercial service permit
  if (input.commercialThirdPartyService) {
    const ref = String(input.section11PermitRef ?? '').trim()
    const expMs = input.section11PermitExpiresAtIso ? Date.parse(input.section11PermitExpiresAtIso) : Number.NaN
    if (!ref || !Number.isFinite(expMs) || expMs <= nowMs) {
      violations.push('TierSchG §11: commercial third-party animal handling/herding requires a valid, unexpired permit from the competent Veterinäramt.')
    }
    else if ((expMs - nowMs) / 86_400_000 <= 60) {
      warnings.push('TierSchG §11 permit expires within 60 days; request renewal from the Veterinäramt.')
    }
  }

  // 5. TierSchG §5 painful interventions & anaesthesia mandate
  if (input.painfulProcedurePlanned && input.anaesthesiaAndAnalgesiaProvided !== true) {
    violations.push('TierSchG §5(1) & §5(3) Nr. 1a: painful interventions (including piglet castration, dehorning, or docking) require effective anaesthesia and post-operative analgesia.')
  }

  // 6. Permanent tethering (Anbindehaltung)
  if (input.permanentTetheringUsed) {
    violations.push('TierSchG §2 / strict EU welfare standard: year-round permanent tethering (ganzjährige Anbindehaltung) restricts species-appropriate movement and is not compliant.')
  }

  // 7. Calf housing (TierSchNutztV §§ 6, 9, 10, 11, read at gesetze-im-internet.de/tierschnutztv on 2026-12-26)
  if (input.species === 'calves') {
    requireFacts('the animals are calves', {
      calfAgeWeeks: input.calfAgeWeeks,
      calfIndividualPenUsed: input.calfIndividualPenUsed,
      calfVisualAndTactileContact: input.calfVisualAndTactileContact,
      calfRoughageAndIronFromDay8: input.calfRoughageAndIronFromDay8,
      ...(input.calfIndividualPenUsed === false && { calfLiveweightKg: input.calfLiveweightKg, calfPenFloorAreaM2PerHead: input.calfPenFloorAreaM2PerHead }),
    })
    if (input.calfAgeWeeks! > 8 && input.calfIndividualPenUsed) {
      violations.push(`TierSchNutztV §9(1): calves older than 8 weeks (${input.calfAgeWeeks} weeks) must be group-housed and may not be kept in individual pens.`)
    }
    if (!input.calfVisualAndTactileContact) {
      violations.push('TierSchNutztV §6(4): calves must have visual and tactile contact with conspecifics.')
    }
    // The eighth day of life begins when a calf is a week old.
    if (input.calfAgeWeeks! >= 1 && !input.calfRoughageAndIronFromDay8) {
      violations.push('TierSchNutztV §11 Nr. 3 and 6: calves from day 8 of life must receive structured roughage and sufficient iron intake.')
    }
    if (input.calfLiveweightKg !== undefined && input.calfPenFloorAreaM2PerHead !== undefined) {
      const requiredM2 = minCalfFloorM2(input.calfLiveweightKg)
      if (input.calfPenFloorAreaM2PerHead < requiredM2) {
        violations.push(`TierSchNutztV §10(1): calf floor area (${input.calfPenFloorAreaM2PerHead} m^2/head) is below the ${requiredM2} m^2/head statutory minimum for ${input.calfLiveweightKg} kg liveweight.`)
      }
    }
    warnings.push(input.calfIndividualPenUsed
      ? 'TierSchNutztV §§ 7 to 9: the length and width of the single pen were not checked.'
      : 'TierSchNutztV §10(2): a group of up to three needs a pen of 4.5 m^2, or 6 m^2 over eight weeks of age, whatever the calves weigh. The pen as a whole was not checked.')
  }

  const compliant = violations.length === 0
  const status: TierSchGAuditVerdict['status'] = !compliant ? 'non_compliant' : warnings.length > 0 ? 'compliant_with_warnings' : 'compliant'
  const core = {
    standard: 'TierSchG-Audit-v1',
    species: input.species,
    compliant,
    status,
    violations,
    warnings,
    legalReferences,
  }

  return {
    ...core,
    certificateSha256: sha256Hex(canonicalJson(core)),
  }
}
