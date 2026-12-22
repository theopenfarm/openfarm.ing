/**
 * RTK-GNSS / SAPOS NTRIP Base-Station Precision, PDOP & Auto-Steer Lockout Guard.
 */

import { isAbove, roundUp } from '../limits'

export interface RtkGnssInput {
  fixMode: 'rtk_fix' | 'rtk_float' | 'dgps' | 'standalone'
  satellitesUsed: number
  pdop: number
  baselineDistanceKm: number
  correctionAgeSeconds: number
  operationType: 'precision_hoe_or_seed' | 'spraying_or_fertilizing' | 'tillage'
}

export interface RtkGnssEvaluation {
  estimatedHorizontalErrorCm: number
  maxAllowedErrorCm: number
  autoSteerCleared: boolean
  status: 'rtk_locked' | 'degraded_warning' | 'lockout_manual_control'
  advisories: string[]
}

const MAX_ERROR_CM: Record<RtkGnssInput['operationType'], number> = {
  precision_hoe_or_seed: 2.5,
  spraying_or_fertilizing: 12.0,
  tillage: 25.0,
}

const VALID_FIX_MODES = new Set(['rtk_fix', 'rtk_float', 'dgps', 'standalone'])

export function evaluateRtkGnss(input: RtkGnssInput): RtkGnssEvaluation {
  const advisories: string[] = []
  const validOp = Object.prototype.hasOwnProperty.call(MAX_ERROR_CM, input.operationType)
  const validFix = VALID_FIX_MODES.has(input.fixMode)
  const numericsOk = [
    input.satellitesUsed,
    input.pdop,
    input.baselineDistanceKm,
    input.correctionAgeSeconds,
  ].every(v => typeof v === 'number' && Number.isFinite(v) && v >= 0)

  if (!validOp || !validFix || !numericsOk) {
    return {
      estimatedHorizontalErrorCm: 999,
      maxAllowedErrorCm: validOp ? MAX_ERROR_CM[input.operationType] : 2.5,
      autoSteerCleared: false,
      status: 'lockout_manual_control',
      advisories: ['Fail-closed RTK-GNSS lockout: unknown fixMode/operationType or non-finite GNSS telemetry.'],
    }
  }
  // Standard RTK accuracy: 1.0 cm + 1 ppm (0.1 cm/km) scaled by PDOP and correction latency
  let baseCm = 1.0 + Math.max(0, input.baselineDistanceKm) * 0.1
  if (input.fixMode === 'rtk_float') baseCm = 14 + input.baselineDistanceKm * 0.5
  else if (input.fixMode === 'dgps') baseCm = 45
  else if (input.fixMode === 'standalone') baseCm = 180

  const pdopPenalty = input.pdop > 2.5 ? 1 + (input.pdop - 2.5) * 0.35 : 1.0
  const agePenalty = input.correctionAgeSeconds > 5 ? 1 + (input.correctionAgeSeconds - 5) * 0.15 : 1.0
  const errorCm = baseCm * pdopPenalty * agePenalty
  const estimatedHorizontalErrorCm = roundUp(errorCm, 1)
  const maxAllowedErrorCm = MAX_ERROR_CM[input.operationType]

  if (input.satellitesUsed < 8) {
    advisories.push(`Low GNSS satellite count (${input.satellitesUsed} < 8): tree-line multipath may drop RTK FIX.`)
  }
  if (input.correctionAgeSeconds > 10) {
    advisories.push(`NTRIP RTCM3 correction stream stale (${input.correctionAgeSeconds} s): verify cellular/LoRa RTK link.`)
  }

  const autoSteerCleared = !isAbove(errorCm, maxAllowedErrorCm) && input.satellitesUsed >= 6 && input.correctionAgeSeconds <= 15
  let status: RtkGnssEvaluation['status'] = 'rtk_locked'
  if (!autoSteerCleared) {
    status = 'lockout_manual_control'
    // Name each reason for the lockout, not only the error estimate.
    const reasons = [
      isAbove(errorCm, maxAllowedErrorCm) ? `horizontal error (${estimatedHorizontalErrorCm} cm) exceeds the ${maxAllowedErrorCm} cm tolerance for ${input.operationType}` : '',
      input.satellitesUsed < 6 ? `only ${input.satellitesUsed} satellites in use (6 needed)` : '',
      input.correctionAgeSeconds > 15 ? `corrections are ${input.correctionAgeSeconds} s old (15 s at most)` : '',
    ].filter(Boolean).join('; ')
    advisories.push(`${reasons.charAt(0).toUpperCase()}${reasons.slice(1)}: pause auto-steer/camera-hoe.`)
  }
  else if (input.fixMode !== 'rtk_fix' || input.pdop > 3.0) {
    status = 'degraded_warning'
  }

  return {
    estimatedHorizontalErrorCm,
    maxAllowedErrorCm,
    autoSteerCleared,
    status,
    advisories,
  }
}
