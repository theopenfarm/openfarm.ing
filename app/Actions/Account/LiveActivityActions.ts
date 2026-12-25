import type { LiveActivityKind } from '../../Support/notifications/live-activity'
import { Action } from '@stacksjs/actions'
import { rateLimit } from '@stacksjs/router'
import { accessibleFarmsFor } from '../../Support/dashboard'
import { holdingId } from '../../Support/farmer-ownership'
import { seeOther, wantsHtml } from '../../Support/formResponse'
import {
  buildFlightActivityState,
  listActiveLiveActivitiesForUser,
  listUserLiveActivityTokens,
  publishLiveActivityUpdate,
  registerLiveActivityToken,
  unregisterLiveActivityToken,
} from '../../Support/notifications/live-activity'
import { isSameOriginRequest, sameOriginRejection } from '../../Support/sameOrigin'
import { userFromNativeRequest } from '../../Support/session'

const PRIVATE_JSON: Record<string, string> = {
  'Cache-Control': 'private, no-store',
  'Vary': 'Cookie, Authorization',
}

const VALID_KINDS: readonly LiveActivityKind[] = ['lone_worker', 'herd_move', 'flight']

function unauth(request: RequestInstance): Response {
  return wantsHtml(request)
    ? seeOther('/login?next=%2Fdashboard%2Fnotifications', request)
    : Response.json({ ok: false, code: 'unauthorized', message: 'Sign in required.' }, { status: 401, headers: PRIVATE_JSON })
}

/** `GET /api/live-activities` — active Live Activities (Craft iOS + Web Live Dock) across the user's holdings. */
export const LiveActivityIndexAction = new Action({
  name: 'LiveActivityIndexAction',
  description: 'List active Live Activities and registered Craft ActivityKit tokens for the signed-in user',
  method: 'GET',

  async handle(request: RequestInstance) {
    const farmer = await userFromNativeRequest(request as unknown as { headers: Headers, method?: string, url?: string })
    if (!farmer?.id)
      return unauth(request)

    const activities = await listActiveLiveActivitiesForUser(farmer.id, farmer.email, farmer.emailVerified)
    const tokens = listUserLiveActivityTokens(farmer.id)
    return Response.json({ ok: true, activities, tokens }, { status: 200, headers: PRIVATE_JSON })
  },
})

/** `POST /api/live-activities/register` — register an iOS ActivityKit push token from Craft for a live shift, drive, or flight. */
export const LiveActivityRegisterAction = new Action({
  name: 'LiveActivityRegisterAction',
  description: 'Register an Apple ActivityKit Live Activity push token for a field shift, herding drive, or drone flight',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()
    await rateLimit('live-activity-register', 30).per('minute')

    const farmer = await userFromNativeRequest(request as unknown as { headers: Headers, method?: string, url?: string })
    if (!farmer?.id)
      return unauth(request)

    const farmId = holdingId(request.get('farm_id') ?? request.get('farmId'))
    const rawKind = String(request.get('kind') ?? '').trim().toLowerCase()
    const entityId = String(request.get('entity_id') ?? request.get('entityId') ?? '').trim()
    const pushToken = String(request.get('push_token') ?? request.get('pushToken') ?? '').trim()
    const label = String(request.get('label') ?? '').trim() || undefined

    if (!farmId || !(VALID_KINDS as readonly string[]).includes(rawKind)) {
      return Response.json(
        { ok: false, code: 'invalid_live_activity', message: 'Provide a valid farm_id and kind (lone_worker, herd_move, or flight).' },
        { status: 422, headers: PRIVATE_JSON },
      )
    }

    const holdings = await accessibleFarmsFor(farmer.id, farmer.email, farmer.emailVerified)
    if (!holdings.some(h => h.id === farmId)) {
      return Response.json(
        { ok: false, code: 'holding_forbidden', message: 'This account cannot subscribe to that holding.' },
        { status: 403, headers: PRIVATE_JSON },
      )
    }

    const saved = registerLiveActivityToken({
      userId: farmer.id,
      farmId,
      kind: rawKind as LiveActivityKind,
      entityId,
      pushToken,
      deviceLabel: label,
    })
    if (!saved.ok)
      return Response.json({ ok: false, code: 'invalid_token', message: saved.message }, { status: 422, headers: PRIVATE_JSON })

    return Response.json({
      ok: true,
      registration: saved.registration,
      tokens: listUserLiveActivityTokens(farmer.id),
    }, { status: 201, headers: PRIVATE_JSON })
  },
})

/** `POST /api/live-activities/unregister` — remove a registered ActivityKit push token. */
export const LiveActivityUnregisterAction = new Action({
  name: 'LiveActivityUnregisterAction',
  description: 'Unregister an Apple ActivityKit Live Activity push token',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()
    await rateLimit('live-activity-unregister', 30).per('minute')

    const farmer = await userFromNativeRequest(request as unknown as { headers: Headers, method?: string, url?: string })
    if (!farmer?.id)
      return unauth(request)

    const id = String(request.get('id') ?? '').trim()
    const removed = unregisterLiveActivityToken(farmer.id, id)
    return wantsHtml(request)
      ? seeOther('/dashboard/notifications?ok=live_removed#live-activities', request)
      : Response.json({ ok: true, removed, tokens: listUserLiveActivityTokens(farmer.id) }, { status: 200, headers: PRIVATE_JSON })
  },
})

/**
 * `POST /api/live-activities/demo` — lets signed-in admins/farmers launch,
 * advance, or end a live simulated Drone Scouting Live Activity so they can
 * preview the Web Live Activity Dock and Craft ActivityKit payload immediately.
 */
export const LiveActivityDemoAction = new Action({
  name: 'LiveActivityDemoAction',
  description: 'Start, advance, or end a live preview Drone Scouting Live Activity',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()
    await rateLimit('live-activity-demo', 20).per('minute')

    const farmer = await userFromNativeRequest(request as unknown as { headers: Headers, method?: string, url?: string })
    if (!farmer?.id)
      return unauth(request)

    const holdings = await accessibleFarmsFor(farmer.id, farmer.email, farmer.emailVerified)
    const requestedFarmId = holdingId(request.get('farm_id'))
    const holding = (requestedFarmId ? holdings.find(h => h.id === requestedFarmId) : null) ?? holdings[0]
    if (!holding) {
      return wantsHtml(request)
        ? seeOther('/dashboard/notifications?e=invalid', request)
        : Response.json({ ok: false, code: 'no_holding', message: 'No accessible holding for Live Activity preview.' }, { status: 403, headers: PRIVATE_JSON })
    }

    const op = String(request.get('op') ?? 'start').trim().toLowerCase()
    const entityId = `demo-sortie-${holding.id}`
    const state = op === 'end'
      ? buildFlightActivityState({
          farmId: holding.id,
          flightId: 0,
          fieldName: 'Oberer Acker',
          purposeLabel: 'Weed mapping',
          status: 'complete',
          hectaresCovered: 34.2,
          highFindings: 2,
          totalFindings: 9,
          durationMinutes: 19,
        })
      : buildFlightActivityState({
          farmId: holding.id,
          flightId: 0,
          fieldName: 'Oberer Acker',
          purposeLabel: 'Weed mapping',
          status: 'in_progress',
          hectaresCovered: 22.4,
          highFindings: 2,
          totalFindings: 9,
          durationMinutes: 12,
        })

    const { snapshot, push } = await publishLiveActivityUpdate({
      farmId: holding.id,
      kind: 'flight',
      entityId,
      title: `${holding.name} · Oberer Acker`,
      href: `/dashboard/detections?farm=${holding.id}&severity=high`,
      state,
      event: op === 'end' ? 'end' : 'update',
      isDemo: true,
    })

    return wantsHtml(request)
      ? seeOther(`/dashboard/notifications?ok=${op === 'end' ? 'live_ended' : 'live_started'}#live-activities`, request)
      : Response.json({ ok: true, activity: snapshot, push }, { status: 200, headers: PRIVATE_JSON })
  },
})
