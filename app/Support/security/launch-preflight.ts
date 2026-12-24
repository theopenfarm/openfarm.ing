import type { Pose3D } from './rover-safety'

function isPose(value: unknown): value is Pose3D {
  const pose = value as Partial<Pose3D> | null | undefined
  return [pose?.xM, pose?.yM, pose?.altitudeAglM].every(n => typeof n === 'number' && Number.isFinite(n))
}

type Reading = 'number' | 'amount' | 'amount_or_none' | 'flag' | 'text' | readonly string[] | 'ids'

/**
 * Every reading the gates decide on. A comparison with a reading nobody sent
 * is false, which each gate would take for "within limits", so all of them have
 * to be there before any gate is asked.
 */
const READINGS: Record<'gnss' | 'rf' | 'dock' | 'airspace' | 'ntrip', Record<string, Reading>> = {
  gnss: {
    fixQuality: ['rtk_fixed', 'rtk_float', 'dgps', 'gnss_3d', 'no_fix'],
    satellitesVisible: 'amount',
    constellationCount: 'amount',
    horizontalAccuracyM: 'amount',
    velocityInnovationMs: 'number',
    altitudeInnovationM: 'number',
    positionJumpM: 'number',
    cn0AnomalyDetected: 'flag',
  },
  rf: {
    wireguardPrimaryUp: 'flag',
    wireguardBackupSimUp: 'flag',
    outOfBandLorawanKillReady: 'flag',
    noiseFloorRiseDb: 'number',
    unexpectedGcsSystemIds: 'ids',
    companionHeartbeatAgeMs: 'amount',
  },
  dock: {
    cabinetTamperSwitchOpen: 'flag',
    cabinetShockDetected: 'flag',
    tpmAttestationValid: 'flag',
    physicalPortsLocked: 'flag',
    nearestPresenceM: 'amount',
    lidCurrentRatio: 'amount',
    ambientTempC: 'number',
    dewPointC: 'number',
    cabinetHeaterHealthy: 'flag',
    batterySerial: 'text',
    cellVoltageDeltaMv: 'number',
    batteryTempC: 'number',
    batteryTempRiseCPerMin: 'number',
    cabinetVocHydrogenPpm: 'amount',
  },
  airspace: {
    notamFeedAgeMinutes: 'amount',
    activeTemporaryRestrictionOverlap: 'flag',
    nearestMannedTrafficDistanceKm: 'amount_or_none',
    remoteIdBroadcastVerified: 'flag',
    operatorRegistrationId: 'text',
    nearestLightningKm: 'amount_or_none',
    windShearGustDeltaMs: 'number',
  },
  ntrip: {
    casterUrl: 'text',
    tlsVerified: 'flag',
    anchorDriftM: 'number',
    baselineKm: 'amount',
    correctionAgeSeconds: 'amount',
  },
}

/** What a reading has to be, for the one who has to send it; null when it is. */
function readingFault(value: unknown, reading: Reading): string | null {
  const isNumber = typeof value === 'number' && Number.isFinite(value)
  switch (reading) {
    case 'number': return isNumber ? null : 'a number'
    case 'amount': return isNumber && value >= 0 ? null : 'a number of 0 or more'
    case 'amount_or_none': return value === null || (isNumber && value >= 0) ? null : 'a number of 0 or more, or null when the receiver works and sees none'
    case 'flag': return typeof value === 'boolean' ? null : 'true or false'
    case 'text': return typeof value === 'string' && value.trim() ? null : 'a text'
    case 'ids': return Array.isArray(value) && value.every(id => Number.isInteger(id)) ? null : 'a list of system ids, empty when there are none'
    default: return typeof value === 'string' && reading.includes(value) ? null : `one of ${reading.join(', ')}`
  }
}

function unreportedReadings(section: keyof typeof READINGS, values: Record<string, unknown>): string[] {
  return Object.entries(READINGS[section]).flatMap(([name, reading]) => {
    const fault = readingFault(values[name], reading)
    return fault ? [`Reading "${section}.${name}" is missing or unusable: send ${fault}.`] : []
  })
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

  for (const section of ['gnss', 'rf', 'dock', 'airspace', ...(ntripDeclaredUnused ? [] : ['ntrip'])] as Array<keyof typeof READINGS>) {
    if (body[section] && typeof body[section] === 'object')
      missingSections.push(...unreportedReadings(section, body[section]))
  }

  const fcDigest = typeof body.flightControllerDigestSha256 === 'string' ? body.flightControllerDigestSha256.trim() : ''
  const companionDigest = typeof body.companionDigestSha256 === 'string' ? body.companionDigestSha256.trim() : ''
  if (!fcDigest || !companionDigest) {
    missingSections.push('Both flightControllerDigestSha256 and companionDigestSha256 hardware geofence digests are required.')
  }

  return missingSections
}
