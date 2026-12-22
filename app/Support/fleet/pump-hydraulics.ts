/**
 * Irrigation Pump Hydraulics (Hazen-Williams Friction Loss), Wire-to-Water Efficiency
 * & Mainline Pipe-Burst / Dry-Run Cavitation Shutoff Guard.
 */

import { isBelow, roundDown } from '../limits'

export interface PumpHydraulicsInput {
  flowRateM3PerHour: number
  nominalFlowRateM3PerHour: number
  dischargePressureBar: number
  nominalPressureBar: number
  staticElevationHeadM: number
  pipeLengthM: number
  pipeInternalDiameterMm: number
  /** Pipe roughness for the friction figures only; no verdict rests on it. 140, new plastic pipe, when unknown. */
  hazenWilliamsC?: number
  electricalInputKw: number
}

export interface PumpHydraulicsEvaluation {
  frictionHeadLossM: number
  expectedSystemHeadM: number
  totalDynamicHeadM: number
  hydraulicPowerKw: number
  wireToWaterEfficiencyPct: number
  faultDetected: 'none' | 'mainline_pipe_burst' | 'cavitation_or_blockage' | 'low_pump_efficiency'
  emergencyShutoffRecommended: boolean
  advisories: string[]
}

export function evaluatePumpHydraulics(input: PumpHydraulicsInput): PumpHydraulicsEvaluation {
  const hazenValid = input.hazenWilliamsC === undefined
    || (typeof input.hazenWilliamsC === 'number' && Number.isFinite(input.hazenWilliamsC) && input.hazenWilliamsC > 0 && input.hazenWilliamsC <= 180)
  const numericsOk = hazenValid && [
    input.flowRateM3PerHour,
    input.nominalFlowRateM3PerHour,
    input.dischargePressureBar,
    input.nominalPressureBar,
    input.staticElevationHeadM,
    input.pipeLengthM,
    input.pipeInternalDiameterMm,
    input.electricalInputKw,
  ].every(v => typeof v === 'number' && Number.isFinite(v))
    && input.nominalFlowRateM3PerHour > 0
    && input.nominalPressureBar > 0
    && input.pipeLengthM > 0
    && input.pipeInternalDiameterMm > 0
    && input.electricalInputKw > 0
    && input.flowRateM3PerHour >= 0
    && input.dischargePressureBar >= 0

  if (!numericsOk) {
    return {
      frictionHeadLossM: 0,
      expectedSystemHeadM: 0,
      totalDynamicHeadM: 0,
      hydraulicPowerKw: 0,
      wireToWaterEfficiencyPct: 0,
      faultDetected: 'cavitation_or_blockage',
      emergencyShutoffRecommended: true,
      advisories: ['Fail-closed pump shutoff: invalid or non-finite flow, pressure, Hazen-Williams C, pipe, or power telemetry.'],
    }
  }
  const qM3s = Math.max(0.0001, input.flowRateM3PerHour / 3600)
  const dM = Math.max(0.025, input.pipeInternalDiameterMm / 1000)
  const c = Math.max(40, input.hazenWilliamsC ?? 140)
  const lenM = Math.max(1, input.pipeLengthM)

  // Hazen-Williams head loss (SI): hf = 10.67 * L * Q^1.852 / (C^1.852 * D^4.8704)
  const frictionHeadLossM = Number((10.67 * lenM * Math.pow(qM3s, 1.852) / (Math.pow(c, 1.852) * Math.pow(dM, 4.8704))).toFixed(2))
  // 1 bar ~= 10.197 m water column; pump outlet pressure gauge already measures total head overcoming static + friction loss.
  const pressureHeadM = input.dischargePressureBar * 10.197
  const expectedSystemHeadM = Number((Math.max(0, input.staticElevationHeadM) + frictionHeadLossM).toFixed(2))
  const totalDynamicHeadM = Number(pressureHeadM.toFixed(2))

  // Hydraulic power P_h (kW) = (rho * g * Q * H) / 1000 ~= 9.81 * Q(m3/s) * H(m)
  const hydraulicKw = 9.81 * (input.flowRateM3PerHour / 3600) * pressureHeadM
  const hydraulicPowerKw = Number(hydraulicKw.toFixed(2))
  const efficiencyPct = (hydraulicKw / input.electricalInputKw) * 100
  const wireToWaterEfficiencyPct = roundDown(efficiencyPct, 1)

  const flowRatio = input.flowRateM3PerHour / input.nominalFlowRateM3PerHour
  const pressureRatio = input.dischargePressureBar / input.nominalPressureBar
  const advisories: string[] = []
  let faultDetected: PumpHydraulicsEvaluation['faultDetected'] = 'none'
  let emergencyShutoffRecommended = false

  if (flowRatio >= 1.25 && pressureRatio <= 0.72) {
    faultDetected = 'mainline_pipe_burst'
    emergencyShutoffRecommended = true
    advisories.push(`Mainline pipe burst suspected (flow ${Math.round(flowRatio * 100)}% nominal, pressure dropped to ${Math.round(pressureRatio * 100)}%): shut off pump immediately to prevent field washout.`)
  }
  else if (flowRatio <= 0.55 && (pressureRatio <= 0.55 || pressureRatio >= 1.28)) {
    faultDetected = 'cavitation_or_blockage'
    emergencyShutoffRecommended = true
    advisories.push(`Dry-run cavitation or closed-valve blockage detected (flow ${Math.round(flowRatio * 100)}% nominal): trip pump protection relay.`)
  }
  else if (isBelow(efficiencyPct, 52)) {
    faultDetected = 'low_pump_efficiency'
    advisories.push(`Low wire-to-water pump efficiency (${wireToWaterEfficiencyPct}%): inspect impeller wear, strainer fouling, or VFD setpoint.`)
  }

  return {
    frictionHeadLossM,
    expectedSystemHeadM,
    totalDynamicHeadM,
    hydraulicPowerKw,
    wireToWaterEfficiencyPct,
    faultDetected,
    emergencyShutoffRecommended,
    advisories,
  }
}
