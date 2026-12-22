/**
 * Compost Hygienization (German BioAbfV) & Biochar Durable Carbon Accounting (EBC / Puro.earth).
 */

export interface CompostBiocharInput {
  carbonPct: number
  nitrogenPct: number
  moisturePct: number
  peakCoreTempC: number
  daysAbove55C: number
  /** Left out, the days above 65 C count. */
  daysAbove60C?: number
  daysAbove65C: number
  /** Left out when no biochar is claimed. A claim needs both lab values below. */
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
  const dryTRaw = input.biocharDryTonnes ?? 0
  const orgCRaw = input.biocharOrganicCarbonPct
  const hCorgRaw = input.biocharHToCorgMolarRatio

  const invalid = !Number.isFinite(input.carbonPct) || input.carbonPct <= 0 || input.carbonPct > 100
    || !Number.isFinite(input.nitrogenPct) || input.nitrogenPct <= 0 || input.nitrogenPct > 100
    || !Number.isFinite(input.moisturePct) || input.moisturePct < 0 || input.moisturePct > 100
    || !Number.isFinite(input.peakCoreTempC) || input.peakCoreTempC < -40 || input.peakCoreTempC > 120
    || !Number.isFinite(input.daysAbove55C) || input.daysAbove55C < 0
    || (input.daysAbove60C !== undefined && !(input.daysAbove60C >= 0))
    || !Number.isFinite(input.daysAbove65C) || input.daysAbove65C < 0
    || !Number.isFinite(dryTRaw) || dryTRaw < 0
    || (orgCRaw !== undefined && (!Number.isFinite(orgCRaw) || orgCRaw < 0 || orgCRaw > 100))
    || (hCorgRaw !== undefined && (!Number.isFinite(hCorgRaw) || hCorgRaw <= 0 || hCorgRaw > 5))

  if (invalid) {
    return {
      cnRatio: 0,
      cnStatus: 'too_wet_high_n',
      bioAbfvHygienized: false,
      moistureStatus: 'anaerobic_risk',
      biocharEbcEligible: false,
      durableCo2eTonnes: 0,
      estimatedCarbonCreditEur: 0,
      warnings: ['Invalid or out-of-range compost/biochar lab parameters: BioAbfV hygienization and EBC carbon eligibility failed closed.'],
    }
  }

  const cn = input.carbonPct / input.nitrogenPct
  const cnRatio = Number(cn.toFixed(1))
  const warnings: string[] = []

  let cnStatus: CompostBiocharEvaluation['cnStatus'] = 'optimal'
  if (cn < 20) {
    cnStatus = 'too_wet_high_n'
    warnings.push(`C:N ratio (${cnRatio}:1) is too narrow; add straw or wood chips to curb NH3 volatilization.`)
  }
  else if (cn > 35) {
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

  // German BioAbfV Anhang 2 Nr. 2.2.2.1: >= 55 C for two weeks, >= 60 C for 6 days or >= 65 C for 3 days, without a break.
  const daysAbove60C = Math.max(input.daysAbove60C ?? 0, input.daysAbove65C)
  const bioAbfvHygienized = (input.peakCoreTempC >= 55 && input.daysAbove55C >= 14)
    || (input.peakCoreTempC >= 60 && daysAbove60C >= 6)
    || (input.peakCoreTempC >= 65 && input.daysAbove65C >= 3)

  if (!bioAbfvHygienized) {
    warnings.push('BioAbfV thermophilic hygienization not yet satisfied (require >= 55 C for 14 d, >= 60 C for 6 d or >= 65 C for 3 d, without a break).')
  }

  const dryT = dryTRaw
  const orgC = orgCRaw
  const hCorg = hCorgRaw
  // EBC & Puro.earth require 0 < H/Corg < 0.7 for century-scale durable carbon removal
  const biocharEbcEligible = dryT > 0 && hCorg !== undefined && hCorg < 0.7 && orgC !== undefined && orgC >= 50

  let durableCo2eTonnes = 0
  if (dryT > 0 && (orgC === undefined || hCorg === undefined)) {
    warnings.push('Biochar organic carbon and H/Corg ratio not measured: no durable carbon is credited without both.')
  }
  else if (biocharEbcEligible) {
    // 1 t C = 3.667 t CO2e; permanence factor ~0.80-0.89 for H/Corg <= 0.4-0.65
    const permanenceFactor = Math.max(0.7, Math.min(0.92, 1.04 - hCorg * 0.4))
    durableCo2eTonnes = Number((dryT * (Math.min(98, orgC) / 100) * 3.667 * permanenceFactor).toFixed(2))
  }
  else if (dryT > 0 && hCorg !== undefined && hCorg >= 0.7) {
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
