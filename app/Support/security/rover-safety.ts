/**
 * Keeping drones clear of the OFR-1 ground rover. The rover's own stops are its
 * hardware safety relay's, never this server's.
 */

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
  const horizontalDistanceM = Math.hypot(dronePose.xM - roverPose.xM, dronePose.yM - roverPose.yM)
  const verticalSeparationM = Math.abs(dronePose.altitudeAglM - roverPose.altitudeAglM)

  // Compared before rounding, and an unreadable position is never clear.
  const insideCylinder = !(horizontalDistanceM >= minH || verticalSeparationM >= minV)
  return {
    clear: !insideCylinder,
    horizontalDistanceM: Math.round(horizontalDistanceM * 100) / 100,
    verticalSeparationM: Math.round(verticalSeparationM * 100) / 100,
    recommendedAction: insideCylinder ? 'climb_and_offset' : 'clear',
  }
}
