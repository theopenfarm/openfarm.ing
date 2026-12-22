/**
 * Electric Fence Energizer Loop, Earthing & German Wolfschutz (>= 4000 V) Audit.
 *
 * Evaluates perimeter electric fences against German Wolf-Deterrence Baseline
 * (Wolfschutz Grundschutz: >= 4000 V under load, ground-rod loss <= 300 V,
 * vegetation leakage current, stored/output Joule energy) and IEC 60335-2-76
 * upper safety ceilings (<= 15,000 V peak, <= 15 J output into 500 Ohm).
 */

import { isBelow, roundUp } from '../limits'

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

const IEC_MAX_VOLTAGE_V = 15_000
const IEC_MAX_OUTPUT_JOULES = 15.0

export function evaluateFenceEnergizer(input: FenceEnergizerInput): FenceEnergizerResult {
  const wolfRequired = input.wolfProtectionRequired ?? true
  const minVoltage = wolfRequired ? 4000 : 2500
  const findings: string[] = []
  const recommendations: string[] = []

  const invalidTelemetry = !Number.isFinite(input.fenceVoltageV)
    || !Number.isFinite(input.earthRodVoltageV)
    || !Number.isFinite(input.leakageCurrentMa)
    || !Number.isFinite(input.outputEnergyJoules)
    || !Number.isFinite(input.fenceLengthKm)
    || input.fenceVoltageV < 0
    || input.earthRodVoltageV < 0
    || input.leakageCurrentMa < 0
    || input.outputEnergyJoules < 0
    || input.fenceLengthKm <= 0

  if (invalidTelemetry) {
    return {
      paddockName: input.paddockName,
      status: 'critical',
      wolfProtectionCompliant: false,
      minRequiredVoltageV: minVoltage,
      earthingHealthy: false,
      estimatedLoadOhms: 0,
      findings: ['CRITICAL: Non-finite or negative electric fence telemetry; fail-closed breach assumed.'],
      recommendations: ['Inspect energizer telemetry node and test fence line manually with a digital fence voltmeter before dusk.'],
    }
  }

  const iecVoltageExceeded = input.fenceVoltageV > IEC_MAX_VOLTAGE_V
  const iecEnergyExceeded = input.outputEnergyJoules > IEC_MAX_OUTPUT_JOULES
  const wolfProtectionCompliant = input.fenceVoltageV >= 4000 && !iecVoltageExceeded && !iecEnergyExceeded
  const earthingHealthy = input.earthRodVoltageV <= 300
  const estimatedLoadOhms = input.leakageCurrentMa > 0
    ? Math.round((input.fenceVoltageV / (input.leakageCurrentMa / 1000)))
    : 99999

  let status: 'compliant' | 'warning' | 'critical' = 'compliant'

  if (iecVoltageExceeded || iecEnergyExceeded) {
    status = 'critical'
    findings.push(`CRITICAL: Energizer output (${input.fenceVoltageV} V / ${input.outputEnergyJoules} J) exceeds IEC 60335-2-76 safety limit (${IEC_MAX_VOLTAGE_V} V / ${IEC_MAX_OUTPUT_JOULES} J).`)
    recommendations.push('Disconnect energizer immediately; non-compliant high-energy shock hazard to humans and livestock.')
  }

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

  const joulesNeeded = Math.max(1.5, input.fenceLengthKm * 0.5)
  const requiredJoules = roundUp(joulesNeeded, 2)
  if (isBelow(input.outputEnergyJoules, joulesNeeded)) {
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
