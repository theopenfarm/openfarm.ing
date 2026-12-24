import { Action } from '@stacksjs/actions'
import { rateLimit } from '@stacksjs/router'
import { summarizeEasaOccurrences } from '../../Support/fleet/easa-occurrence'
import { launchHold } from '../../Support/fleet/flight-blackbox'
import { isSameOriginRequest, sameOriginRejection } from '../../Support/sameOrigin'
import { evaluateAirspaceGate } from '../../Support/security/airspace'
import { assessRfLinkHealth, verifyDualPlaneGeofence } from '../../Support/security/c2-integrity'
import { evaluateDockPreflight } from '../../Support/security/dock-safety'
import { securityOverviewFor } from '../../Support/security/incidents'
import { missingPreflightSections } from '../../Support/security/launch-preflight'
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
 * Fails closed (HTTP 422) whenever a live telemetry section, a single reading in
 * one, or a hardware geofence digest is omitted. A gate that does not apply is declared
 * (`ntripInUse: false`, `roverOnSite: false`) and answered as null.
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

    const missingSections = missingPreflightSections(body)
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

    const ntrip = body.ntripInUse === false ? null : validateNtripAnchor(body.ntrip)

    const geofence = verifyDualPlaneGeofence({
      registeredZoneDigestSha256: overview.zone.zoneDigestSha256,
      flightControllerDigestSha256: body.flightControllerDigestSha256.trim(),
      companionDigestSha256: body.companionDigestSha256.trim(),
    })

    const rf = assessRfLinkHealth(body.rf)
    const dock = evaluateDockPreflight(body.dock)
    const airspace = evaluateAirspaceGate(body.airspace)

    const deconfliction = body.roverOnSite === false ? null : checkAirGroundDeconfliction(body.dronePose, body.roverPose)

    const aircraftSerial = String(body.aircraftSerial ?? body.aircraft_serial ?? '').trim().slice(0, 64)
    const groundingHold = launchHold(scoped.farmId, aircraftSerial)
    const easaOccurrences = summarizeEasaOccurrences(scoped.farmId)
    const soraExpired = Boolean(overview.permit.soraPermitRef) && !overview.permit.soraValid

    const easaReasons: string[] = []
    if (groundingHold)
      easaReasons.push(groundingHold.message)
    if (soraExpired)
      easaReasons.push('EASA Specific Category SORA permit has expired; automated and night launches are blocked until renewed.')
    if (easaOccurrences.overdue72hCount > 0)
      easaReasons.push(`Reg. (EU) 376/2014: ${easaOccurrences.overdue72hCount} mandatory aviation occurrence(s) overdue past 72-hour ECCAIRS 2 deadline.`)

    const blockingReasons = [
      ...(!gnss.trusted ? gnss.reasons : []),
      ...(ntrip && !ntrip.valid ? ntrip.reasons : []),
      ...geofence.reasons,
      ...rf.reasons,
      ...dock.reasons,
      ...airspace.reasons,
      ...(deconfliction && !deconfliction.clear ? ['Drone pose overlaps OFR-1 dynamic air-ground exclusion cylinder.'] : []),
      ...easaReasons,
    ]

    const launchPermitted = blockingReasons.length === 0
    return Response.json({
      ok: launchPermitted,
      data: {
        launchPermitted,
        fallbackToRover: dock.fallbackToRover || airspace.fallbackToRover || !gnss.trusted || easaReasons.length > 0,
        blockingReasons,
        gnss,
        margins,
        ntrip,
        geofence,
        rf,
        dock,
        airspace,
        deconfliction,
        easaCompliance: {
          soraExpired,
          groundingHold: groundingHold?.message ?? null,
          overdue72hOccurrences: easaOccurrences.overdue72hCount,
        },
      },
    }, { status: launchPermitted ? 200 : 422, headers: scoped.headers })
  },
})
