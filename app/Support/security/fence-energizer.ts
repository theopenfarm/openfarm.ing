/**
 * Electric Fence Energizer Loop, Earthing & German Wolfschutz (>= 4000 V) Audit.
 *
 * Evaluates perimeter electric fences against German Wolf-Deterrence Baseline
 * (Wolfschutz Grundschutz: >= 4000 V under load, ground-rod loss <= 300 V,
 * vegetation leakage current, and stored/output Joule energy).
 */

export interface FenceEnergizerInput {
  paddockName: string
  fenceVoltageV: number
  earthRodVoltageV: number
  leakageCurrentMa: number
  outputEnergyJoules: number
  fenceLengthKm: number
  wolfProtectionRequired?: boolean
}

export interface FenceEnergizerResult {
  paddockName: string
  status: 'compliant' | 'warning' | 'critical'
  wolfProtectionCompliant: boolean
  minRequiredVoltageV: number
  earthingHealthy: boolean
  estimatedLoadOhms: number
  findings: string[]
  recommendations: string[]
}

export function evaluateFenceEnergizer(input: FenceEnergizerInput): FenceEnergizerResult {
  const wolfRequired = input.wolfProtectionRequired ?? true
  const minVoltage = wolfRequired ? 4000 : 2500
  const findings: string[] = []
  const recommendations: string[] = []

  const wolfProtectionCompliant = input.fenceVoltageV >= 4000
  const earthingHealthy = input.earthRodVoltageV <= 300
  const estimatedLoadOhms = input.leakageCurrentMa > 0
    ? Math.round((input.fenceVoltageV / (input.leakageCurrentMa / 1000)))
    : 99999

  let status: 'compliant' | 'warning' | 'critical' = 'compliant'

  if (input.fenceVoltageV < minVoltage) {
    status = 'critical'
    findings.push(`Fence voltage ${input.fenceVoltageV} V is below ${minVoltage} V ${wolfRequired ? 'Wolfschutz Grundschutz' : 'containment'} threshold.`)
    recommendations.push('Inspect fence line for broken conductors, shorted insulators, or heavy grass load before dusk.')
  }

  if (!earthingHealthy) {
    status = status === 'critical' ? 'critical' : 'warning'
    findings.push(`Earth-rod voltage loss ${input.earthRodVoltageV} V exceeds 300 V ceiling.`)
    recommendations.push('Add galvanized 1 m earth stakes spaced 3 m apart in moist soil and re-test earthing.')
  }

  if (input.leakageCurrentMa >= 35) {
    status = status === 'critical' ? 'critical' : 'warning'
    findings.push(`High vegetation leakage current detected (${input.leakageCurrentMa} mA).`)
    recommendations.push('Mow under-wire vegetation and verify gate handle spring insulators.')
  }

  const requiredJoules = Math.max(1.5, Number((input.fenceLengthKm * 0.5).toFixed(2)))
  if (input.outputEnergyJoules < requiredJoules) {
    status = status === 'critical' ? 'critical' : 'warning'
    findings.push(`Energizer output ${input.outputEnergyJoules} J is under-sized for ${input.fenceLengthKm} km loop (recommended >= ${requiredJoules} J).`)
    recommendations.push(`Upgrade energizer or split paddock into shorter isolated zones (>= ${requiredJoules} J).`)
  }

  if (findings.length === 0) {
    findings.push(`Fence loop healthy at ${input.fenceVoltageV} V, earth loss ${input.earthRodVoltageV} V, leakage ${input.leakageCurrentMa} mA.`)
  }

  return {
    paddockName: input.paddockName,
    status,
    wolfProtectionCompliant,
    minRequiredVoltageV: minVoltage,
    earthingHealthy,
    estimatedLoadOhms,
    findings,
    recommendations,
  }
}
