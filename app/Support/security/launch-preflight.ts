import type { Pose3D } from './rover-safety'

function isPose(value: unknown): value is Pose3D {
  const pose = value as Partial<Pose3D> | null | undefined
  return [pose?.xM, pose?.yM, pose?.altitudeAglM].every(n => typeof n === 'number' && Number.isFinite(n))
}

/**
 * What a launch preflight request leaves out. Every entry blocks the launch:
 * telemetry nobody sent is not telemetry that passed.
 */
export function missingPreflightSections(body: Record<string, any>): string[] {
  const missingSections: string[] = []
  if (!body.gnss || typeof body.gnss !== 'object')
    missingSections.push('Missing live GNSS/RTK telemetry ("gnss") required for launch preflight.')
  if (!body.rf || typeof body.rf !== 'object')
    missingSections.push('Missing RF/C2 link health telemetry ("rf") required for launch preflight.')
  if (!body.dock || typeof body.dock !== 'object')
    missingSections.push('Missing dock cabinet/BMS/TPM telemetry ("dock") required for launch preflight.')
  if (!body.airspace || typeof body.airspace !== 'object')
    missingSections.push('Missing airspace/NOTAM/Remote-ID telemetry ("airspace") required for launch preflight.')

  // Leaving these out says nothing about them, so it never counts as clear.
  // A holding without one has to say so.
  const ntripDeclaredUnused = body.ntripInUse === false
  if (!ntripDeclaredUnused && (!body.ntrip || typeof body.ntrip !== 'object'))
    missingSections.push('Missing RTK correction source ("ntrip"). Send "ntripInUse": false if the aircraft flies without corrections.')
  const roverDeclaredAbsent = body.roverOnSite === false
  if (!roverDeclaredAbsent && !(isPose(body.dronePose) && isPose(body.roverPose)))
    missingSections.push('Missing aircraft and rover positions ("dronePose", "roverPose"). Send "roverOnSite": false if no rover is out.')

  const fcDigest = typeof body.flightControllerDigestSha256 === 'string' ? body.flightControllerDigestSha256.trim() : ''
  const companionDigest = typeof body.companionDigestSha256 === 'string' ? body.companionDigestSha256.trim() : ''
  if (!fcDigest || !companionDigest) {
    missingSections.push('Both flightControllerDigestSha256 and companionDigestSha256 hardware geofence digests are required.')
  }

  return missingSections
}
