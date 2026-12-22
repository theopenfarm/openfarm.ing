/**
 * Dairy Transition-Cow (Trockensteher) DCAD Anion Balance,
 * Dietary Sulfur Toxicity Ceiling (H2S PEM), Hypocalcemia (Milchfieber) & Post-Calving Ketosis (BHB) Guard.
 */

import { isAbove, isBelow } from '../limits'

export interface TransitionCowDcadInput {
  groupName: string
  rationSodiumPctDm: number
  rationPotassiumPctDm: number
  rationChloridePctDm: number
  rationSulfurPctDm: number
  meanBloodBhbMmolL: number
  bodyConditionScore1To5: number
}

export interface TransitionCowDcadResult {
  groupName: string
  dcadMeqPerKgDm: number
  milkFeverRisk: 'low' | 'moderate' | 'high'
  ketosisStatus: 'normal' | 'subclinical_ketosis' | 'clinical_ketosis'
  sulfurToxicityAlert: boolean
  bcsAlert: boolean
  recommendations: string[]
}

const SULFUR_TOXICITY_CEILING_PCT_DM = 0.40

export function evaluateTransitionCowDcad(input: TransitionCowDcadInput): TransitionCowDcadResult {
  const invalid = !Number.isFinite(input.rationSodiumPctDm) || input.rationSodiumPctDm < 0
    || !Number.isFinite(input.rationPotassiumPctDm) || input.rationPotassiumPctDm < 0
    || !Number.isFinite(input.rationChloridePctDm) || input.rationChloridePctDm < 0
    || !Number.isFinite(input.rationSulfurPctDm) || input.rationSulfurPctDm < 0
    || !Number.isFinite(input.meanBloodBhbMmolL) || input.meanBloodBhbMmolL < 0
    || !Number.isFinite(input.bodyConditionScore1To5) || input.bodyConditionScore1To5 < 1 || input.bodyConditionScore1To5 > 5

  if (invalid) {
    return {
      groupName: input.groupName,
      dcadMeqPerKgDm: 0,
      milkFeverRisk: 'high',
      ketosisStatus: 'clinical_ketosis',
      sulfurToxicityAlert: true,
      bcsAlert: true,
      recommendations: ['Non-finite or out-of-range transition-cow ration/BHB/BCS telemetry; hold anionic salt mix until verified by nutritionist.'],
    }
  }

  // Standard DCAD formula (mEq/kg DM):
  // Na: * 435, K: * 256, Cl: * 282, S: * 624
  const cations = input.rationSodiumPctDm * 435 + input.rationPotassiumPctDm * 256
  const anions = input.rationChloridePctDm * 282 + input.rationSulfurPctDm * 624
  const dcad = cations - anions
  const dcadMeqPerKgDm = Number(dcad.toFixed(1))

  const recommendations: string[] = []
  let milkFeverRisk: TransitionCowDcadResult['milkFeverRisk'] = 'low'

  const sulfurToxicityAlert = input.rationSulfurPctDm > SULFUR_TOXICITY_CEILING_PCT_DM
  // Sulfur toxicity is its own alert: milk fever risk follows the DCAD alone.
  if (sulfurToxicityAlert) {
    recommendations.push(`CRITICAL: Dietary sulfur (${input.rationSulfurPctDm}% DM > 0.40% DM) risks lethal H2S polioencephalomalacia (PEM) and depressed intake; shift anionic balance from sulfate to chloride salts immediately.`)
  }

  if (isAbove(dcad, 50)) {
    milkFeverRisk = 'high'
    recommendations.push(`Close-up DCAD +${dcadMeqPerKgDm} mEq/kg DM is too high (target -50 to -150); lower high-K grass silage and supplement anionic salts to prevent Milchfieber.`)
  }
  else if (isAbove(dcad, -50)) {
    milkFeverRisk = 'moderate'
    recommendations.push(`DCAD ${dcadMeqPerKgDm} mEq/kg DM is slightly above anionic target (-50 to -150); verify urine pH sits between 6.0 and 6.5.`)
  }
  else if (isBelow(dcad, -200)) {
    milkFeverRisk = 'moderate'
    recommendations.push(`DCAD ${dcadMeqPerKgDm} mEq/kg DM risks metabolic acidosis and dry-matter intake drop; reduce anionic salt dosage.`)
  }
  else {
    recommendations.push(`Close-up DCAD ${dcadMeqPerKgDm} mEq/kg DM is well balanced for calcium mobilization.`)
  }

  let ketosisStatus: TransitionCowDcadResult['ketosisStatus'] = 'normal'
  if (input.meanBloodBhbMmolL >= 3.0) {
    ketosisStatus = 'clinical_ketosis'
    recommendations.push(`Clinical ketosis alert (blood BHB ${input.meanBloodBhbMmolL} mmol/L >= 3.0); initiate veterinary propylene glycol/glucose protocol immediately.`)
  }
  else if (input.meanBloodBhbMmolL >= 1.2) {
    ketosisStatus = 'subclinical_ketosis'
    recommendations.push(`Subclinical ketosis detected (blood BHB ${input.meanBloodBhbMmolL} mmol/L >= 1.2); boost fresh-cow energy density and retest in 48 hours.`)
  }

  const bcsAlert = input.bodyConditionScore1To5 > 3.75 || input.bodyConditionScore1To5 < 2.75
  if (input.bodyConditionScore1To5 > 3.75) {
    recommendations.push(`Over-conditioned dry cows (BCS ${input.bodyConditionScore1To5} > 3.75) face elevated lipolysis and fatty-liver ketosis risk.`)
  }
  else if (input.bodyConditionScore1To5 < 2.75) {
    recommendations.push(`Under-conditioned transition cows (BCS ${input.bodyConditionScore1To5} < 2.75) need energy top-up before calving.`)
  }

  return {
    groupName: input.groupName,
    dcadMeqPerKgDm,
    milkFeverRisk,
    ketosisStatus,
    sulfurToxicityAlert,
    bcsAlert,
    recommendations,
  }
}
