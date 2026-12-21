import { Action } from '@stacksjs/actions'
import { log } from '@stacksjs/logging'
import { rateLimit } from '@stacksjs/router'
import { farmFor, requestedFarmIdFromUrl } from '../../Support/dashboard'
import { holdingId } from '../../Support/farmer-ownership'
import { isSameOriginRequest, sameOriginRejection } from '../../Support/sameOrigin'
import { ingestSecurityTriggers, setIncidentLegalHold, setSecurityMode } from '../../Support/security/incidents'
import { getHoldingDuressPins, verifyArmingCodeAsync } from '../../Support/security/resilience'
import { userFromNativeRequest } from '../../Support/session'
import { opsKvDelete, opsKvGet, opsKvUpdate } from '../../Support/sqlite-kv'
import type { SecurityMode } from '../../Support/security/modes'

const PRIVATE_JSON = { 'Cache-Control': 'private, no-store', 'Vary': 'Cookie, Authorization' }
const NS_DURESS_ATTEMPTS = 'security_duress_pin_attempts'
const MAX_DURESS_PIN_FAILURES = 5
const DURESS_LOCKOUT_SECONDS = 900

/**
 * `POST /api/security/duress-check`
 *
 * Verifies a primary vs. silent duress PIN strictly against server-persisted
 * per-holding PIN hashes (never client-supplied hashes or default `'000000'`).
 * When the duress PIN is entered, returns identically to a normal disarm while
 * asynchronously raising a Tier 3 `duress_coercion` incident under Legal Hold
 * so response latency cannot reveal silent duress activation to a coercer.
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

    const reqFarmId = holdingId(request.get('farm_id') ?? request.get('farm')) ?? requestedFarmIdFromUrl((request as unknown as { url?: string }).url)
    const farm = await farmFor(Number(farmer.id), reqFarmId)
    if (!farm?.id)
      return Response.json({ ok: false, message: 'No holding found for this account.' }, { status: 403, headers: PRIVATE_JSON })

    const farmId = Number(farm.id)
    const nowMs = Date.now()
    const attemptKey = `farm:${farmId}`
    const prior = opsKvGet<{ failures: number, lockedUntilMs?: number }>(NS_DURESS_ATTEMPTS, attemptKey, nowMs)
    if (prior?.lockedUntilMs && prior.lockedUntilMs > nowMs) {
      const retryAfter = Math.max(1, Math.ceil((prior.lockedUntilMs - nowMs) / 1000))
      return Response.json(
        { ok: false, disarmed: false, message: 'Too many invalid disarm PIN attempts; keypad temporarily locked.' },
        { status: 429, headers: { ...PRIVATE_JSON, 'Retry-After': String(retryAfter) } },
      )
    }

    const storedPins = getHoldingDuressPins(farmId)
    if (!storedPins?.primaryHash) {
      return Response.json(
        { ok: false, disarmed: false, message: 'Disarm PIN is not configured for this holding.' },
        { status: 412, headers: PRIVATE_JSON },
      )
    }

    const pin = String(request.get('pin') ?? '').trim()
    const verdict = await verifyArmingCodeAsync(pin, {
      primaryHash: storedPins.primaryHash,
      duressHash: storedPins.duressHash,
    })

    if (verdict.matched === 'none') {
      const state = opsKvUpdate<{ failures: number, lockedUntilMs?: number }, { locked: boolean, retryAfter: number }>(
        NS_DURESS_ATTEMPTS,
        attemptKey,
        (cur) => {
          const failures = (cur?.failures ?? 0) + 1
          const locked = failures >= MAX_DURESS_PIN_FAILURES
          const lockedUntilMs = locked ? nowMs + DURESS_LOCKOUT_SECONDS * 1000 : undefined
          return {
            value: { failures, ...(lockedUntilMs ? { lockedUntilMs } : {}) },
            ttlSeconds: DURESS_LOCKOUT_SECONDS,
            result: { locked, retryAfter: locked ? DURESS_LOCKOUT_SECONDS : 0 },
          }
        },
        nowMs,
      )
      if (state.locked) {
        return Response.json(
          { ok: false, disarmed: false, message: 'Too many invalid disarm PIN attempts; keypad temporarily locked.' },
          { status: 429, headers: { ...PRIVATE_JSON, 'Retry-After': String(state.retryAfter) } },
        )
      }
      return Response.json({ ok: false, disarmed: false, message: 'Invalid disarm code.' }, { status: 403, headers: PRIVATE_JSON })
    }

    opsKvDelete(NS_DURESS_ATTEMPTS, attemptKey)
    const startedAt = Date.now()
    // Both primary and silent-duress disarm switch the holding to its working-day
    // mode, so a coercer watching the console or timing the response cannot tell
    // a silent duress from a real disarm. The mode must actually change: a
    // disarm that left the holding armed would be no disarm at all.
    const disarmed = await setSecurityMode(farmId, 'working_day' satisfies SecurityMode)
    if (!disarmed.ok)
      throw new Error(`[SecurityDuressAction] could not switch farm ${farmId} to working_day: ${disarmed.error}`)

    if (verdict.matched === 'duress') {
      const userId = Number(farmer.id)
      // Dispatch escalation asynchronously after identical mode transition.
      void (async () => {
        try {
          const created = await ingestSecurityTriggers(farmId, {
            signals: [{
              sensorName: 'Operator keypad / mobile duress',
              kind: 'dock_tamper',
              zoneLabel: 'Main residence / yard console',
              subject: 'silent_duress_disarm',
              confidence: 1.0,
            }],
          })
          if (created.ok && created.incident?.id) {
            await setIncidentLegalHold([farmId], Number(created.incident.id), true, `DURESS-${Date.now()}`, userId)
          }
        }
        catch (error) {
          log.error(`[SecurityDuressAction] async duress escalation failed for farm ${farmId}: ${error instanceof Error ? error.message : String(error)}`)
        }
      })()
    }

    const elapsedMs = Date.now() - startedAt
    const minWindowMs = 60
    if (elapsedMs < minWindowMs) {
      await new Promise(resolve => setTimeout(resolve, minWindowMs - elapsedMs))
    }

    // Intentionally indistinguishable between primary disarm and silent duress.
    return Response.json({ ok: true, disarmed: true }, { headers: PRIVATE_JSON })
  },
})
