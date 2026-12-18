/**
 * Dairy Transition-Cow (Trockensteher) DCAD Anion Balance,
 * Hypocalcemia (Milchfieber) & Post-Calving Ketosis (BHB) Guard.
 */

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
  bcsAlert: boolean
  recommendations: string[]
}

export function evaluateTransitionCowDcad(input: TransitionCowDcadInput): TransitionCowDcadResult {
  // Standard DCAD formula (mEq/kg DM):
  // Na: * 435, K: * 256, Cl: * 282, S: * 624
  const cations = input.rationSodiumPctDm * 435 + input.rationPotassiumPctDm * 256
  const anions = input.rationChloridePctDm * 282 + input.rationSulfurPctDm * 624
  const dcadMeqPerKgDm = Number((cations - anions).toFixed(1))

  const recommendations: string[] = []
  let milkFeverRisk: TransitionCowDcadResult['milkFeverRisk'] = 'low'

  if (dcadMeqPerKgDm > 50) {
    milkFeverRisk = 'high'
    recommendations.push(`Close-up DCAD +${dcadMeqPerKgDm} mEq/kg DM is too high (target -50 to -150); lower high-K grass silage and supplement anionic salts to prevent Milchfieber.`)
  }
  else if (dcadMeqPerKgDm > -50) {
    milkFeverRisk = 'moderate'
    recommendations.push(`DCAD ${dcadMeqPerKgDm} mEq/kg DM is slightly above anionic target (-50 to -150); verify urine pH sits between 6.0 and 6.5.`)
  }
  else if (dcadMeqPerKgDm < -200) {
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
    bcsAlert,
    recommendations,
  }
}
