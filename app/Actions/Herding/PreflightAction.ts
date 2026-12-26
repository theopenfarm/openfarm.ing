import { Action } from '@stacksjs/actions'
import { rateLimit } from '@stacksjs/router'
import Herd from '../../Models/Herd'
import { checkFieldEntryClearance } from '../../Support/agronomy/phi-rei-lockout'
import { farmIdsForAction, refuseHolding } from '../../Support/holding-request'
import { holdingId } from '../../Support/farmer-ownership'
import { launchHold } from '../../Support/fleet/flight-blackbox'
import { assessPreflightWelfare, envelopeFor } from '../../Support/herding/envelope'
import { envelopeContextForHerd, parseWeatherFromRequest } from '../../Support/herding/moves'
import { herdWeather } from '../../Support/herding/weather'
import { isSameOriginRequest, sameOriginRejection } from '../../Support/sameOrigin'
import { securityOverviewFor } from '../../Support/security/incidents'
import { userFromNativeRequest } from '../../Support/session'

const PRIVATE_JSON = { 'Cache-Control': 'private, no-store', 'Vary': 'Cookie, Authorization' }

/**
 * `POST /api/herding/preflight`
 *
 * Dry-run pre-flight welfare check (THI heat stress, wind, footing, light,
 * birthing window, and horse habituation) returning the resolved envelope and
 * any blocking reasons or advisories before planning or authorising.
 */
export default new Action({
  name: 'HerdingPreflightAction',
  description: 'Evaluate pre-flight livestock welfare gates for one mob and weather snapshot',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()

    await rateLimit('herding-preflight', 60).per('minute')

    const farmer = await userFromNativeRequest(request as unknown as { headers: Headers })
    if (!farmer?.id)
      return new Response(null, { status: 401, headers: PRIVATE_JSON })

    const access = await farmIdsForAction(request, farmer, 'herding:read')
    if (!access.ok)
      return refuseHolding(access, request, '/dashboard?e=noholding', PRIVATE_JSON)
    const ownedIds = access.farmIds

    const herdId = holdingId(request.get('herd_id'))
    if (herdId === null)
      return Response.json({ success: false, message: 'Valid mob ID is required.' }, { status: 422, headers: PRIVATE_JSON })

    const herd = await Herd.where('id', herdId).whereIn('farm_id', ownedIds).first() as any
    if (!herd?.id)
      return Response.json({ success: false, message: 'No such mob on this holding.' }, { status: 404, headers: PRIVATE_JSON })

    const weather = await herdWeather(herd.field_id, parseWeatherFromRequest(key => request.get(key)))

    const context = envelopeContextForHerd(herd, weather)
    const envelope = envelopeFor(herd.pressure_profile, context)
    const preflight = assessPreflightWelfare(envelope, context)
    const destinationFieldId = holdingId(request.get('destination_field_id'))
    const grazeClearance = destinationFieldId !== null
      ? checkFieldEntryClearance(Number(herd.farm_id), destinationFieldId, 'livestock_graze')
      : null

    if (grazeClearance && !grazeClearance.cleared) {
      preflight.ok = false
      for (const blocker of grazeClearance.blockingLockouts)
        preflight.blockReasons.push(blocker.reason)
    }

    const farmId = Number(herd.farm_id)
    const aircraftSerial = String(request.get('aircraft_serial') ?? '').trim().slice(0, 64)
    const groundingHold = launchHold(farmId, aircraftSerial)
    if (groundingHold) {
      preflight.ok = false
      preflight.blockReasons.push(groundingHold.message)
    }
    const overview = await securityOverviewFor(farmId)
    if (overview.permit.soraPermitRef && !overview.permit.soraValid) {
      preflight.ok = false
      preflight.blockReasons.push('EASA Specific Category SORA permit has expired; aerial herding dispatch is blocked until renewed.')
    }

    return Response.json({ data: { preflight, envelope, grazeClearance, groundingHold: groundingHold?.message ?? null } }, { headers: PRIVATE_JSON })
  },
})
