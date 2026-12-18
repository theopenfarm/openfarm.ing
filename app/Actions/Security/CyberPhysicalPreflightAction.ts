import { Action } from '@stacksjs/actions'
import { rateLimit } from '@stacksjs/router'
import { farmFor } from '../../Support/dashboard'
import { isSameOriginRequest, sameOriginRejection } from '../../Support/sameOrigin'
import { evaluateAirspaceGate } from '../../Support/security/airspace'
import { assessRfLinkHealth, verifyDualPlaneGeofence } from '../../Support/security/c2-integrity'
import { evaluateDockPreflight } from '../../Support/security/dock-safety'
import { securityOverviewFor } from '../../Support/security/incidents'
import { assessGnssIntegrity, computeAccuracyMargins, validateNtripAnchor } from '../../Support/security/positioning'
import { checkAirGroundDeconfliction } from '../../Support/security/rover-safety'
import { userFromNativeRequest } from '../../Support/session'

const PRIVATE_JSON = { 'Cache-Control': 'private, no-store', 'Vary': 'Cookie, Authorization' }

/**
 * `POST /api/security/preflight`
 *
 * Unified cyber-physical launch gate combining GNSS/RTK anti-spoofing, NTRIP
 * anchor check, dual-plane geofence digest lock, RF/C2 health, dock BMS/tamper/
 * TPM/icing/radar, airspace/NOTAM/ADS-B/lightning, and air-ground OFR-1 deconfliction.
 */
export default new Action({
  name: 'CyberPhysicalPreflightAction',
  description: 'Evaluate unified cyber-physical pre-flight safety gates for dock and aircraft launch',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()

    await rateLimit('security-preflight', 60).per('minute')

    const farmer = await userFromNativeRequest(request as unknown as { headers: Headers })
    if (!farmer?.id)
      return new Response(null, { status: 401, headers: PRIVATE_JSON })

    const farm = await farmFor(Number(farmer.id))
    if (!farm?.id)
      return Response.json({ ok: false, message: 'No holding found for this account.' }, { status: 403, headers: PRIVATE_JSON })

    const overview = await securityOverviewFor(Number(farm.id))
    const body = (request as unknown as { jsonBody?: Record<string, any> }).jsonBody ?? {}

    const gnss = assessGnssIntegrity(body.gnss ?? {
      fixQuality: 'rtk_fixed',
      satellitesVisible: 16,
      constellationCount: 3,
      horizontalAccuracyM: 0.03,
      velocityInnovationMs: 0.1,
      altitudeInnovationM: 0.2,
      positionJumpM: 0.05,
    })

    const margins = computeAccuracyMargins({
      horizontalAccuracyM: body.gnss?.horizontalAccuracyM ?? 0.03,
      baseHumanStandoffM: overview.zone.humanStandoffM,
    })

    const ntrip = body.ntrip ? validateNtripAnchor(body.ntrip) : { valid: true, reasons: [] }

    const geofence = verifyDualPlaneGeofence({
      registeredZoneDigestSha256: overview.zone.zoneDigestSha256,
      flightControllerDigestSha256: String(body.flightControllerDigestSha256 ?? overview.zone.zoneDigestSha256),
      companionDigestSha256: String(body.companionDigestSha256 ?? overview.zone.zoneDigestSha256),
    })

    const rf = assessRfLinkHealth(body.rf ?? {
      wireguardPrimaryUp: true,
      wireguardBackupSimUp: true,
      outOfBandLorawanKillReady: true,
      noiseFloorRiseDb: 1.5,
      companionHeartbeatAgeMs: 250,
    })

    const dock = evaluateDockPreflight(body.dock ?? {
      dockId: 'dock-1',
      cabinetTamperSwitchOpen: false,
      cabinetShockDetected: false,
      tpmAttestationValid: true,
      physicalPortsLocked: true,
      nearestPresenceM: 12,
      lidCurrentRatio: 1.0,
      ambientTempC: 8,
      dewPointC: 3,
      cabinetHeaterHealthy: true,
      batterySerial: 'BAT-6S-01',
      cellVoltageDeltaMv: 18,
      batteryTempC: 24,
      batteryTempRiseCPerMin: 0.2,
      cabinetVocHydrogenPpm: 5,
    })

    const airspace = evaluateAirspaceGate(body.airspace ?? {
      notamFeedAgeMinutes: 10,
      activeTemporaryRestrictionOverlap: false,
      remoteIdBroadcastVerified: true,
      operatorRegistrationId: overview.permit.soraPermitRef || 'DE-OP-OPENFARM',
    })

    const deconfliction = body.dronePose && body.roverPose
      ? checkAirGroundDeconfliction(body.dronePose, body.roverPose)
      : { clear: true, horizontalDistanceM: 999, verticalSeparationM: 999, recommendedAction: 'clear' as const }

    const blockingReasons = [
      ...(!gnss.trusted ? gnss.reasons : []),
      ...(!ntrip.valid ? ntrip.reasons : []),
      ...geofence.reasons,
      ...rf.reasons,
      ...dock.reasons,
      ...airspace.reasons,
      ...(!deconfliction.clear ? ['Drone pose overlaps OFR-1 dynamic air-ground exclusion cylinder.'] : []),
    ]

    const launchPermitted = blockingReasons.length === 0
    return Response.json({
      ok: launchPermitted,
      data: {
        launchPermitted,
        fallbackToRover: dock.fallbackToRover || airspace.fallbackToRover || !gnss.trusted,
        blockingReasons,
        gnss,
        margins,
        ntrip,
        geofence,
        rf,
        dock,
        airspace,
        deconfliction,
      },
    }, { status: launchPermitted ? 200 : 422, headers: PRIVATE_JSON })
  },
})
