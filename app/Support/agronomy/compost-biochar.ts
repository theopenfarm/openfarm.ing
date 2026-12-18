/**
 * Compost Hygienization (German BioAbfV) & Biochar Durable Carbon Accounting (EBC / Puro.earth).
 */

export interface CompostBiocharInput {
  carbonPct: number
  nitrogenPct: number
  moisturePct: number
  peakCoreTempC: number
  daysAbove55C: number
  daysAbove65C: number
  biocharDryTonnes?: number
  biocharOrganicCarbonPct?: number
  biocharHToCorgMolarRatio?: number
}

export interface CompostBiocharEvaluation {
  cnRatio: number
  cnStatus: 'optimal' | 'too_wet_high_n' | 'slow_high_c'
  bioAbfvHygienized: boolean
  moistureStatus: 'optimal' | 'too_dry' | 'anaerobic_risk'
  biocharEbcEligible: boolean
  durableCo2eTonnes: number
  estimatedCarbonCreditEur: number
  warnings: string[]
}

export function evaluateCompostAndBiochar(input: CompostBiocharInput): CompostBiocharEvaluation {
  const cnRatio = Number((Math.max(1, input.carbonPct) / Math.max(0.1, input.nitrogenPct)).toFixed(1))
  const warnings: string[] = []

  let cnStatus: CompostBiocharEvaluation['cnStatus'] = 'optimal'
  if (cnRatio < 20) {
    cnStatus = 'too_wet_high_n'
    warnings.push(`C:N ratio (${cnRatio}:1) is too narrow; add straw or wood chips to curb NH3 volatilization.`)
  }
  else if (cnRatio > 35) {
    cnStatus = 'slow_high_c'
    warnings.push(`C:N ratio (${cnRatio}:1) is too wide; add nitrogen-rich manure or green clippings to accelerate thermophilic phase.`)
  }

  let moistureStatus: CompostBiocharEvaluation['moistureStatus'] = 'optimal'
  if (input.moisturePct < 45) {
    moistureStatus = 'too_dry'
    warnings.push(`Windrow moisture (${input.moisturePct}%) is below 45%; microbial activity will stall.`)
  }
  else if (input.moisturePct > 65) {
    moistureStatus = 'anaerobic_risk'
    warnings.push(`Windrow moisture (${input.moisturePct}%) exceeds 65%; turn pile to prevent anaerobic CH4/N2O emissions.`)
  }

  // German BioAbfV §3a thermophilic hygienization: >=55 C for 14 days OR >=65 C for 7 days
  const bioAbfvHygienized = (input.peakCoreTempC >= 55 && input.daysAbove55C >= 14)
    || (input.peakCoreTempC >= 65 && input.daysAbove65C >= 7)

  if (!bioAbfvHygienized) {
    warnings.push('BioAbfV thermophilic hygienization not yet satisfied (require >= 55 C for 14 d or >= 65 C for 7 d).')
  }

  const dryT = Math.max(0, input.biocharDryTonnes ?? 0)
  const orgC = Math.max(0, Math.min(98, input.biocharOrganicCarbonPct ?? 75))
  const hCorg = input.biocharHToCorgMolarRatio ?? 0.55
  // EBC & Puro.earth require H/Corg < 0.7 for century-scale durable carbon removal
  const biocharEbcEligible = dryT > 0 && hCorg < 0.7 && orgC >= 50

  let durableCo2eTonnes = 0
  if (biocharEbcEligible) {
    // 1 t C = 3.667 t CO2e; permanence factor ~0.80-0.89 for H/Corg <= 0.4-0.65
    const permanenceFactor = Math.max(0.7, Math.min(0.92, 1.04 - hCorg * 0.4))
    durableCo2eTonnes = Number((dryT * (orgC / 100) * 3.667 * permanenceFactor).toFixed(2))
  }
  else if (dryT > 0 && hCorg >= 0.7) {
    warnings.push(`Biochar H/Corg molar ratio (${hCorg}) >= 0.7 fails EBC/Puro permanence criterion.`)
  }

  const estimatedCarbonCreditEur = Number((durableCo2eTonnes * 135).toFixed(2))

  return {
    cnRatio,
    cnStatus,
    bioAbfvHygienized,
    moistureStatus,
    biocharEbcEligible,
    durableCo2eTonnes,
    estimatedCarbonCreditEur,
    warnings,
  }
}
