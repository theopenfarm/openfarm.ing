import { Action } from '@stacksjs/actions'
import { rateLimit } from '@stacksjs/router'
import { isSameOriginRequest, sameOriginRejection } from '../../Support/sameOrigin'
import { evaluateAirspaceGate } from '../../Support/security/airspace'
import { assessRfLinkHealth, verifyDualPlaneGeofence } from '../../Support/security/c2-integrity'
import { evaluateDockPreflight } from '../../Support/security/dock-safety'
import { securityOverviewFor } from '../../Support/security/incidents'
import { assessGnssIntegrity, computeAccuracyMargins, validateNtripAnchor } from '../../Support/security/positioning'
import { checkAirGroundDeconfliction } from '../../Support/security/rover-safety'
import { requireScopedHolding } from '../../Support/session'

/**
 * `POST /api/security/preflight`
 *
 * Unified cyber-physical launch gate combining GNSS/RTK anti-spoofing, NTRIP
 * anchor check, dual-plane geofence digest lock, RF/C2 health, dock BMS/tamper/
 * TPM/icing/radar, airspace/NOTAM/ADS-B/lightning, and air-ground OFR-1 deconfliction.
 *
 * Fails closed (HTTP 422) whenever live telemetry sections or hardware geofence
 * digests are omitted.
 */
export default new Action({
  name: 'CyberPhysicalPreflightAction',
  description: 'Evaluate unified cyber-physical pre-flight safety gates for dock and aircraft launch',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()

    await rateLimit('security-preflight', 60).per('minute')

    const scoped = await requireScopedHolding(request as unknown as { headers: Headers, url?: string, jsonBody?: Record<string, unknown> }, 'security:read', { problemJson: true })
    if (!scoped.ok) return scoped.response

    const overview = await securityOverviewFor(scoped.farmId)
    const body = (request as unknown as { jsonBody?: Record<string, any> }).jsonBody ?? {}

    const missingSections: string[] = []
    if (!body.gnss || typeof body.gnss !== 'object')
      missingSections.push('Missing live GNSS/RTK telemetry ("gnss") required for launch preflight.')
    if (!body.rf || typeof body.rf !== 'object')
      missingSections.push('Missing RF/C2 link health telemetry ("rf") required for launch preflight.')
    if (!body.dock || typeof body.dock !== 'object')
      missingSections.push('Missing dock cabinet/BMS/TPM telemetry ("dock") required for launch preflight.')
    if (!body.airspace || typeof body.airspace !== 'object')
      missingSections.push('Missing airspace/NOTAM/Remote-ID telemetry ("airspace") required for launch preflight.')

    const fcDigest = typeof body.flightControllerDigestSha256 === 'string' ? body.flightControllerDigestSha256.trim() : ''
    const companionDigest = typeof body.companionDigestSha256 === 'string' ? body.companionDigestSha256.trim() : ''
    if (!fcDigest || !companionDigest) {
      missingSections.push('Both flightControllerDigestSha256 and companionDigestSha256 hardware geofence digests are required.')
    }

    if (missingSections.length > 0) {
      return Response.json({
        ok: false,
        data: {
          launchPermitted: false,
          fallbackToRover: true,
          blockingReasons: missingSections,
        },
      }, { status: 422, headers: scoped.headers })
    }

    const gnss = assessGnssIntegrity(body.gnss)
    const margins = computeAccuracyMargins({
      horizontalAccuracyM: Number(body.gnss.horizontalAccuracyM),
      baseHumanStandoffM: overview.zone.humanStandoffM,
    })

    const ntrip = body.ntrip ? validateNtripAnchor(body.ntrip) : { valid: true, reasons: [] }

    const geofence = verifyDualPlaneGeofence({
      registeredZoneDigestSha256: overview.zone.zoneDigestSha256,
      flightControllerDigestSha256: fcDigest,
      companionDigestSha256: companionDigest,
    })

    const rf = assessRfLinkHealth(body.rf)
    const dock = evaluateDockPreflight(body.dock)
    const airspace = evaluateAirspaceGate({
      ...body.airspace,
      operatorRegistrationId: body.airspace.operatorRegistrationId ?? overview.permit.soraPermitRef,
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
    }, { status: launchPermitted ? 200 : 422, headers: scoped.headers })
  },
})
