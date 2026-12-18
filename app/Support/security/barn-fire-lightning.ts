/**
 * Hay-Barn Spontaneous-Combustion Core Probe (>= 70 C) &
 * DIN EN 62305 Lightning / PV Surge Protection Guard.
 *
 * Implements German agricultural fire-brigade guidance (Feuerwehr / LWK):
 * - < 50 C: normal curing
 * - 55-69 C: critical monitoring (probe every 2 hours)
 * - >= 70 C: spontaneous-combustion danger - alert Feuerwehr immediately,
 *   DO NOT move or open bales before fire-brigade hose lines are charged.
 */

export interface BarnFireLightningInput {
  barnName: string
  baleCoreTempC: number
  baleMoisturePct: number
  hasPvArray: boolean
  pvSpdType12Installed: boolean
  daysSinceLightningInspection: number
  lightningClass?: 'LPS-II' | 'LPS-III'
}

export interface BarnFireLightningResult {
  barnName: string
  fireRiskLevel: 'normal' | 'elevated' | 'critical_monitor' | 'imminent_ignition'
  doNotMoveBales: boolean
  lightningCompliant: boolean
  pvSurgeCompliant: boolean
  nextLightningInspectionDueDays: number
  findings: string[]
  actions: string[]
}

export function evaluateBarnFireAndLightning(input: BarnFireLightningInput): BarnFireLightningResult {
  const findings: string[] = []
  const actions: string[] = []
  const maxInspectionDays = (input.lightningClass ?? 'LPS-III') === 'LPS-II' ? 730 : 1460
  const nextLightningInspectionDueDays = maxInspectionDays - input.daysSinceLightningInspection
  const lightningCompliant = nextLightningInspectionDueDays >= 0
  const pvSurgeCompliant = !input.hasPvArray || input.pvSpdType12Installed

  let fireRiskLevel: BarnFireLightningResult['fireRiskLevel'] = 'normal'
  let doNotMoveBales = false

  if (input.baleCoreTempC >= 70) {
    fireRiskLevel = 'imminent_ignition'
    doNotMoveBales = true
    findings.push(`CRITICAL: Bale core temperature ${input.baleCoreTempC} C reached >= 70 C spontaneous-combustion threshold.`)
    actions.push('Call Feuerwehr (112) immediately. DO NOT tear open or move hay bales before charged water lines are in place.')
  }
  else if (input.baleCoreTempC >= 55) {
    fireRiskLevel = 'critical_monitor'
    findings.push(`Bale core temperature ${input.baleCoreTempC} C is in critical 55-69 C fermentation zone.`)
    actions.push('Probe stack every 2 hours with a calibrated Heusonde and prepare controlled unloading with fire watch.')
  }
  else if (input.baleCoreTempC >= 45 || input.baleMoisturePct > 18) {
    fireRiskLevel = 'elevated'
    findings.push(`Elevated curing risk (core ${input.baleCoreTempC} C, moisture ${input.baleMoisturePct}%).`)
    actions.push('Increase barn ventilation and re-check core temperature within 12 hours.')
  }
  else {
    findings.push(`Hay stack stable at ${input.baleCoreTempC} C core temperature and ${input.baleMoisturePct}% moisture.`)
  }

  if (!pvSurgeCompliant) {
    findings.push('Rooftop PV array lacks required Type 1+2 DC/AC Surge Protection Device (SPD) per DIN VDE 0100-712.')
    actions.push('Install Type 1+2 SPD arrestors and verify roof equipotential bonding before next thunderstorm season.')
  }

  if (!lightningCompliant) {
    findings.push(`DIN EN 62305 lightning protection inspection overdue by ${Math.abs(nextLightningInspectionDueDays)} days.`)
    actions.push('Schedule certified VDE/DIN EN 62305 lightning-rod resistance and bonding inspection.')
  }

  return {
    barnName: input.barnName,
    fireRiskLevel,
    doNotMoveBales,
    lightningCompliant,
    pvSurgeCompliant,
    nextLightningInspectionDueDays,
    findings,
    actions,
  }
}
