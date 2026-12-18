import { Action } from '@stacksjs/actions'
import { rateLimit } from '@stacksjs/router'
import { farmFor } from '../../Support/dashboard'
import { isSameOriginRequest, sameOriginRejection } from '../../Support/sameOrigin'
import { ingestSecurityTriggers, setIncidentLegalHold } from '../../Support/security/incidents'
import { hashSecurityPin, verifyArmingCode } from '../../Support/security/resilience'
import { userFromNativeRequest } from '../../Support/session'

const PRIVATE_JSON = { 'Cache-Control': 'private, no-store', 'Vary': 'Cookie, Authorization' }

/**
 * `POST /api/security/duress-check`
 *
 * Verifies a primary vs. silent duress PIN. When the duress PIN is entered,
 * responds identically to a normal disarm (`{ ok: true, disarmed: true }`) so
 * a coercer sees nothing unusual, while silently raising a Tier 3
 * `duress_coercion` incident and freezing evidence under Legal Hold.
 */
export default new Action({
  name: 'SecurityDuressAction',
  description: 'Verify primary or silent duress disarm code with coercion escalation',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()

    await rateLimit('security-duress', 15).per('minute')

    const farmer = await userFromNativeRequest(request as unknown as { headers: Headers })
    if (!farmer?.id)
      return new Response(null, { status: 401, headers: PRIVATE_JSON })

    const farm = await farmFor(Number(farmer.id))
    if (!farm?.id)
      return Response.json({ ok: false, message: 'No holding found for this account.' }, { status: 403, headers: PRIVATE_JSON })

    const pin = String(request.get('pin') ?? '').trim()
    const primaryHash = String(request.get('primary_hash') ?? '').trim() || hashSecurityPin('000000')
    const duressHash = String(request.get('duress_hash') ?? '').trim() || null

    const verdict = verifyArmingCode(pin, { primaryHash, duressHash })

    if (verdict.matched === 'none')
      return Response.json({ ok: false, disarmed: false, message: 'Invalid disarm code.' }, { status: 403, headers: PRIVATE_JSON })

    if (verdict.matched === 'duress') {
      const created = await ingestSecurityTriggers(Number(farm.id), {
        signals: [{
          sensorName: 'Operator keypad / mobile duress',
          kind: 'dock_tamper',
          zoneLabel: 'Main residence / yard console',
          subject: 'silent_duress_disarm',
          confidence: 1.0,
        }],
      })
      if (created.ok && created.incident?.id) {
        await setIncidentLegalHold([Number(farm.id)], Number(created.incident.id), true, `DURESS-${Date.now()}`, Number(farmer.id))
      }
      // Intentionally indistinguishable from a normal primary disarm response.
      return Response.json({ ok: true, disarmed: true }, { headers: PRIVATE_JSON })
    }

    return Response.json({ ok: true, disarmed: true }, { headers: PRIVATE_JSON })
  },
})
