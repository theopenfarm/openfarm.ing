import { Action } from '@stacksjs/actions'
import { db } from '@stacksjs/database'
import { rateLimit } from '@stacksjs/router'
import { claimDrone, disconnectDrone, endOfDay, forgetClaim, readSetupCode } from '../../Support/drone/link'
import { droneOverview } from '../../Support/drone/overview'
import { holdingId } from '../../Support/farmer-ownership'
import { seeOther, wantsHtml } from '../../Support/formResponse'
import { auditHoldingAction, holdingForAction } from '../../Support/holding-request'
import { isSameOriginRequest, sameOriginRejection } from '../../Support/sameOrigin'
import { userFromNativeRequest } from '../../Support/session'

/** The farmer's side of setting up a drone: `/dashboard/drone`. */

const PRIVATE_JSON = { 'Cache-Control': 'private, no-store', 'Vary': 'Cookie, Authorization' }
const PAGE = '/dashboard/drone'
/** Connecting one switches capabilities on and books flights, so it takes both. */
const MAY_SET_UP = { all: ['fleet:write', 'flights:write'] } as const

const REFUSALS = {
  code: { status: 422, message: 'Enter the 8 characters printed on the drone.' },
  taken: { status: 409, message: 'Another holding is already connecting a drone with this code.' },
  papers: { status: 422, message: 'Give the registration number, the permit number, and both end dates, today or later.' },
  notfound: { status: 404, message: 'No such drone on this holding.' },
  in_flight: { status: 409, message: 'The drone is in the air. Disconnect it once it has landed.' },
} as const

function done(request: RequestInstance, farmId: number, ok: string, data: Record<string, unknown> = {}): Response {
  return wantsHtml(request) ? seeOther(`${PAGE}?farm=${farmId}&ok=${ok}`, request) : Response.json({ ok: true, status: ok, ...data }, { headers: PRIVATE_JSON })
}

function refuse(request: RequestInstance, farmId: number, reason: keyof typeof REFUSALS): Response {
  const { status, message } = REFUSALS[reason]
  return wantsHtml(request) ? seeOther(`${PAGE}?farm=${farmId}&e=${reason}`, request) : Response.json({ ok: false, message }, { status, headers: PRIVATE_JSON })
}

type Farmer = NonNullable<Awaited<ReturnType<typeof userFromNativeRequest>>>

async function manager(request: RequestInstance): Promise<{ farmer: Farmer, farmId: number } | Response> {
  if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
    return sameOriginRejection()
  await rateLimit('drone-setup', 20).per('minute')
  const farmer = await userFromNativeRequest(request as unknown as { headers: Headers })
  if (!farmer?.id)
    return wantsHtml(request) ? seeOther('/login', request) : Response.json({ ok: false, message: 'Sign in required.' }, { status: 401, headers: PRIVATE_JSON })
  const access = await holdingForAction(request as never, farmer, MAY_SET_UP)
  if (!access.ok)
    return wantsHtml(request) ? seeOther('/dashboard?e=noholding', request) : Response.json({ ok: false, message: access.message }, { status: access.status, headers: PRIVATE_JSON })
  return { farmer, farmId: access.farm.id }
}

export const DroneConnectAction = new Action({
  name: 'DroneConnectAction',
  description: 'Connect a drone by the setup code printed on it',
  method: 'POST',

  async handle(request: RequestInstance) {
    const access = await manager(request)
    if (access instanceof Response)
      return access
    const { farmer, farmId } = access
    if (request.get('intent') === 'cancel') {
      forgetClaim(farmId)
      return done(request, farmId, 'cancelled')
    }
    const code = readSetupCode(request.get('setup_code'))
    if (!code)
      return refuse(request, farmId, 'code')
    const picked = String(request.get('pick') ?? '')
    const outcome = await claimDrone(farmId, Number(farmer.id), code, new Date(), /^[0-9a-f]{12}$/.test(picked) ? picked : undefined)
    if (outcome.status === 'taken')
      return refuse(request, farmId, 'taken')
    auditHoldingAction(request as never, farmer, farmId, { action: outcome.status === 'connected' ? 'drone.connected' : 'drone.code_entered', target: outcome.status === 'connected' ? `drone:${outcome.droneId}` : 'drone' })
    return done(request, farmId, outcome.status, outcome.status === 'connected' ? { droneId: outcome.droneId } : {})
  },
})

export const DronePapersAction = new Action({
  name: 'DronePapersAction',
  description: 'Record the registration, insurance and flight permit of a drone that did not bring them',
  method: 'POST',

  async handle(request: RequestInstance) {
    const access = await manager(request)
    if (access instanceof Response)
      return access
    const { farmer, farmId } = access
    const droneId = holdingId(request.getParam('id'))
    const read = (key: string) => String(request.get(key) ?? '').trim()
    const [registration, permit] = [read('operator_registration_id'), read('flight_permit')]
    const [insuredUntil, permitUntil] = [endOfDay(read('insurance_until')), endOfDay(read('flight_permit_until'))]
    const ahead = (iso: string | null): iso is string => iso !== null && Date.parse(iso) > Date.now()
    if (registration.length < 5 || registration.length > 60 || permit.length < 3 || permit.length > 120 || !ahead(insuredUntil) || !ahead(permitUntil))
      return refuse(request, farmId, 'papers')
    const saved = droneId
      ? await db.updateTable('drones').set({
          operator_registration_id: registration,
          insurance_expires_at: insuredUntil,
          flight_permit_ref: permit,
          flight_permit_expires_at: permitUntil,
          // Answered; the next check-in says whether anything else holds it.
          hold_reason: null,
          updated_at: new Date().toISOString(),
        }).where('id', '=', droneId).where('farm_id', '=', farmId).where('device_key_hash', 'is not', null).returning(['id']).executeTakeFirst()
      : null
    if (!saved)
      return refuse(request, farmId, 'notfound')
    auditHoldingAction(request as never, farmer, farmId, { action: 'drone.papers', target: `drone:${droneId}` })
    return done(request, farmId, 'papers')
  },
})

export const DroneDisconnectAction = new Action({
  name: 'DroneDisconnectAction',
  description: 'Take a drone off the holding; its logbook and flights stay',
  method: 'POST',

  async handle(request: RequestInstance) {
    const access = await manager(request)
    if (access instanceof Response)
      return access
    const { farmer, farmId } = access
    const droneId = holdingId(request.getParam('id'))
    const outcome = droneId ? await disconnectDrone(farmId, droneId) : 'notfound'
    if (outcome !== 'disconnected')
      return refuse(request, farmId, outcome)
    auditHoldingAction(request as never, farmer, farmId, { action: 'drone.disconnected', target: `drone:${droneId}` })
    return done(request, farmId, 'disconnected')
  },
})

/** What `/dashboard/drone` asks while it is open, to show news without a reload by hand. */
export const DroneStatusAction = new Action({
  name: 'DroneStatusAction',
  description: 'Whether anything about the holding\'s drones changed',
  method: 'GET',

  async handle(request: RequestInstance) {
    await rateLimit('drone-status', 60).per('minute')
    const farmer = await userFromNativeRequest(request as unknown as { headers: Headers })
    if (!farmer?.id)
      return Response.json({ ok: false, message: 'Sign in required.' }, { status: 401, headers: PRIVATE_JSON })
    const access = await holdingForAction(request as never, farmer, 'fleet:read')
    if (!access.ok)
      return Response.json({ ok: false, message: access.message }, { status: access.status, headers: PRIVATE_JSON })
    const { signature, drones, waiting } = await droneOverview(access.farm.id)
    return Response.json({ ok: true, data: { signature, waiting: waiting !== null, drones: drones.map(({ id, callsign, state, hold }) => ({ id, callsign, state, hold })) } }, { headers: PRIVATE_JSON })
  },
})
