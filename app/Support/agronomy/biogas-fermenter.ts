/**
 * Agricultural Biogas Digester (Fermenter) FOS/TAC Acidosis,
 * Desulfurization H2S Breakthrough & Gasholder Flare Safety Guard.
 */

export interface BiogasFermenterInput {
  regime: 'mesophilic' | 'thermophilic'
  digesterTempC: number
  fosMgPerL: number // Volatile organic acids
  tacMgPerL: number // Total inorganic carbonate buffer
  rawBiogasH2sPpm: number
  cleanedBiogasH2sPpm: number
  methanePct: number
  gasholderFillPct: number
}

export interface BiogasFermenterEvaluation {
  fosTacRatio: number
  biologyStatus: 'optimal' | 'overfed_warning' | 'acidosis_crash_risk' | 'underfed'
  thermalStatus: 'stable' | 'drift_alert'
  chpDesulfurizationSafe: boolean
  flareTriggerRecommended: boolean
  alerts: string[]
}

export function evaluateBiogasFermenter(input: BiogasFermenterInput): BiogasFermenterEvaluation {
  const alerts: string[] = []
  const fosTacRatio = Number((Math.max(0, input.fosMgPerL) / Math.max(100, input.tacMgPerL)).toFixed(3))

  let biologyStatus: BiogasFermenterEvaluation['biologyStatus'] = 'optimal'
  if (fosTacRatio >= 0.6) {
    biologyStatus = 'acidosis_crash_risk'
    alerts.push(`FOS/TAC ratio (${fosTacRatio}) >= 0.60: halt substrate feeding immediately to prevent volatile fatty acid digester crash.`)
  }
  else if (fosTacRatio >= 0.45) {
    biologyStatus = 'overfed_warning'
    alerts.push(`FOS/TAC ratio (${fosTacRatio}) rising above 0.45: reduce maize-silage feed rate by 20% and check trace elements (Co/Ni/Se).`)
  }
  else if (fosTacRatio < 0.2) {
    biologyStatus = 'underfed'
  }

  const [minT, maxT] = input.regime === 'mesophilic' ? [37, 43] : [50, 56]
  const thermalStatus: BiogasFermenterEvaluation['thermalStatus'] = (input.digesterTempC < minT || input.digesterTempC > maxT) ? 'drift_alert' : 'stable'
  if (thermalStatus === 'drift_alert') {
    alerts.push(`Digester temperature (${input.digesterTempC} C) outside ${input.regime} band (${minT}-${maxT} C).`)
  }

  // CHP engines require cleaned biogas H2S <= 150-200 ppm to prevent sulfuric acid oil/piston corrosion
  const chpDesulfurizationSafe = input.cleanedBiogasH2sPpm <= 200
  if (!chpDesulfurizationSafe) {
    alerts.push(`Cleaned biogas H2S (${input.cleanedBiogasH2sPpm} ppm > 200 ppm): activated-carbon filter breakthrough; protect CHP engine.`)
  }

  const flareTriggerRecommended = input.gasholderFillPct >= 92
  if (flareTriggerRecommended) {
    alerts.push(`Gasholder fill (${input.gasholderFillPct}% >= 92%): ramp CHP load or arm emergency gas flare before overpressure valve lifts.`)
  }
  if (input.methanePct < 48) {
    alerts.push(`Low methane concentration (${input.methanePct}%): check air-dosing blower for excess oxygen dilution.`)
  }

  return {
    fosTacRatio,
    biologyStatus,
    thermalStatus,
    chpDesulfurizationSafe,
    flareTriggerRecommended,
    alerts,
  }
}
