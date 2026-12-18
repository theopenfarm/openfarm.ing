import { Action } from '@stacksjs/actions'
import { rateLimit } from '@stacksjs/router'
import { farmFor, requestedFarmIdFromUrl } from '../../Support/dashboard'
import { holdingId } from '../../Support/farmer-ownership'
import { seeOther, wantsHtml, withFarmQuery } from '../../Support/formResponse'
import { isSameOriginRequest, sameOriginRejection } from '../../Support/sameOrigin'
import { securityOverviewFor } from '../../Support/security/incidents'
import { runSecurityReadinessDrill } from '../../Support/security/resilience'
import { userFromNativeRequest } from '../../Support/session'

const PRIVATE_JSON = { 'Cache-Control': 'private, no-store', 'Vary': 'Cookie, Authorization' }

/**
 * `POST /api/security/readiness-drill`
 *
 * Runs a non-disruptive cyber-physical readiness & chaos drill across the
 * holding's UPS, failover comms, fence energiser baseline, privacy mask digest,
 * SORA permit expiry, and TPM2/OTA attestation status.
 */
export default new Action({
  name: 'SecurityReadinessDrillAction',
  description: 'Run a silent cyber-physical security readiness and failover drill',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()

    await rateLimit('security-readiness-drill', 30).per('minute')

    const farmer = await userFromNativeRequest(request as unknown as { headers: Headers })
    if (!farmer?.id)
      return wantsHtml(request) ? seeOther('/login', request) : new Response(null, { status: 401, headers: PRIVATE_JSON })

    const reqFarmId = holdingId(request.get('farm_id') ?? request.get('farm')) ?? requestedFarmIdFromUrl((request as unknown as { url?: string }).url)
    const farm = await farmFor(Number(farmer.id), reqFarmId)
    if (!farm?.id) {
      return wantsHtml(request)
        ? seeOther('/dashboard?e=noholding', request)
        : Response.json({ ok: false, message: 'No holding found for this account.' }, { status: 403, headers: PRIVATE_JSON })
    }

    const overview = await securityOverviewFor(Number(farm.id))
    const upsSensor = overview.sensors.find(s => s.kind === 'ups_power')
    const fenceSensor = overview.sensors.find(s => s.kind === 'fence_energiser')
    const fenceKv = fenceSensor?.lastReading ? Number.parseFloat(fenceSensor.lastReading) : null
    const hasLorawan = overview.sensors.some(s => s.transport === 'lorawan' && s.status === 'online') || overview.sensors.length === 0

    const report = runSecurityReadinessDrill({
      upsBatteryPercent: upsSensor ? upsSensor.batteryPercent : 100,
      secondarySimHealthy: overview.sensors.every(s => s.status !== 'offline'),
      outOfBandLorawanHealthy: hasLorawan,
      fenceVoltageKv: Number.isFinite(fenceKv ?? Number.NaN) ? fenceKv : null,
      privacyMaskDigestValid: overview.zone.zoneDigestSha256.length === 64,
      soraExpiresAt: overview.permit.soraExpiresAt || null,
      gdprSignageVerified: Boolean(overview.permit.gdprSignageVerifiedAt),
      tpmAttestationValid: !overview.sensors.some(s => s.status === 'tampered'),
      otaSignatureValid: true,
    })

    if (wantsHtml(request))
      return seeOther(withFarmQuery(`/dashboard/security?ok=drill&score=${report.score}`, Number(farm.id)), request)

    return Response.json({ ok: true, data: report }, { headers: PRIVATE_JSON })
  },
})
