/**
 * OFR-1 ground rover cyber-physical safety (ISO 18497), shared air-ground
 * dynamic exclusion deconfliction, rollover/ditch protection, anti-theft
 * immobilizer, and autonomous gate anti-tailgating verification.
 */

export interface RoverSafetyTelemetry {
  roverId: string
  /** Dual-channel hardware safety PLC healthy and E-Stop loop closed. */
  safetyPlcHealthy: boolean
  eStopEngaged: boolean
  tactileBumperTriggered: boolean
  lidarProtectiveFieldClear: boolean
  /** Current IMU pitch/roll magnitude (degrees). */
  tiltDegrees: number
  /** Wheel-slip percentage (0..100) for mud/ditch entrapment detection. */
  wheelSlipPercent: number
  insideSlurryOrDitchNoGo: boolean
  /** True when rover is disarmed/parked yet detects trailer lift or off-farm movement. */
  armed: boolean
  liftOrTowDetected: boolean
  outsideFarmBoundary: boolean
  /** Autonomous gate anti-tailgating telemetry. */
  gatePassedRecently?: boolean
  gateClosedLockedConfirmed?: boolean
  secondsSinceGatePassage?: number
}

export interface RoverSafetyVerdict {
  drivePermitted: boolean
  engageHardwareStop: boolean
  engageAntiTheftImmobilizer: boolean
  activateRecoveryBeacon: boolean
  raiseGateStuckAlert: boolean
  reasons: string[]
}

export function evaluateRoverSafety(input: RoverSafetyTelemetry): RoverSafetyVerdict {
  const reasons: string[] = []
  let engageHardwareStop = false
  let engageAntiTheftImmobilizer = false
  let activateRecoveryBeacon = false
  let raiseGateStuckAlert = false

  // 1. ISO 18497 hardware safety PLC, E-Stop, bumper, LiDAR protective field (#24)
  if (!input.safetyPlcHealthy || input.eStopEngaged || input.tactileBumperTriggered || !input.lidarProtectiveFieldClear) {
    engageHardwareStop = true
    reasons.push('ISO 18497 hardware safety interlock triggered (PLC/E-Stop/bumper/LiDAR field); drivetrain torque cut.')
  }

  // 2. Rollover, mud-entrapment & drainage-ditch no-go guard (#26)
  if (input.tiltDegrees > 18) {
    engageHardwareStop = true
    reasons.push(`Rover tilt ${input.tiltDegrees.toFixed(1)} deg exceeds 18 deg rollover cutoff.`)
  }
  if (input.insideSlurryOrDitchNoGo) {
    engageHardwareStop = true
    reasons.push('Rover entered slurry-channel or drainage-ditch no-go geofence.')
  }
  if (input.wheelSlipPercent > 65) {
    engageHardwareStop = true
    reasons.push(`Severe wheel slip (${input.wheelSlipPercent}%) indicates mud entrapment; halting to prevent trench slide.`)
  }

  // 3. Anti-theft immobilizer, tilt-tow alarm & recovery beacon (#27)
  if ((!input.armed && input.liftOrTowDetected) || input.outsideFarmBoundary) {
    engageHardwareStop = true
    engageAntiTheftImmobilizer = true
    activateRecoveryBeacon = true
    reasons.push('Unauthorized OFR-1 lift/tow or off-holding movement detected: motor phases shorted, siren active, LoRa/LTE recovery beacon enabled.')
  }

  // 4. Autonomous gate-interlock & anti-tailgating (#28)
  if (input.gatePassedRecently && !input.gateClosedLockedConfirmed && (input.secondsSinceGatePassage ?? 0) > 20) {
    raiseGateStuckAlert = true
    reasons.push(`Farm gate failed to confirm closed_locked within ${input.secondsSinceGatePassage} s after rover passage; holding threshold and firing Tier 3 alert.`)
  }

  return {
    drivePermitted: !engageHardwareStop && !raiseGateStuckAlert,
    engageHardwareStop,
    engageAntiTheftImmobilizer,
    activateRecoveryBeacon,
    raiseGateStuckAlert,
    reasons,
  }
}

export interface Pose3D {
  xM: number
  yM: number
  altitudeAglM: number
}

/**
 * Shared air-ground dynamic 3D exclusion cylinder separating drones from OFR-1
 * so low hovers never collide with the rover or blow dust/straw into LiDAR optics (#25).
 */
export function checkAirGroundDeconfliction(
  dronePose: Pose3D,
  roverPose: Pose3D,
  options: { minHorizontalM?: number, minVerticalM?: number } = {},
): { clear: boolean, horizontalDistanceM: number, verticalSeparationM: number, recommendedAction: 'clear' | 'climb_and_offset' } {
  const minH = options.minHorizontalM ?? 15
  const minV = options.minVerticalM ?? 12
  const horizontalDistanceM = Math.round(Math.hypot(dronePose.xM - roverPose.xM, dronePose.yM - roverPose.yM) * 100) / 100
  const verticalSeparationM = Math.round(Math.abs(dronePose.altitudeAglM - roverPose.altitudeAglM) * 100) / 100

  const insideCylinder = horizontalDistanceM < minH && verticalSeparationM < minV
  return {
    clear: !insideCylinder,
    horizontalDistanceM,
    verticalSeparationM,
    recommendedAction: insideCylinder ? 'climb_and_offset' : 'clear',
  }
}
