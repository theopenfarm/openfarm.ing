import { Action } from '@stacksjs/actions'
import { rateLimit } from '@stacksjs/router'
import Field from '../../Models/Field'
import { holdingId } from '../../Support/farmer-ownership'
import { seeOther, wantsHtml } from '../../Support/formResponse'
import { GATE_REACH_M, gateKey, gateOnField, MAX_GATES, metresToOutline, readPosition, surveyOf } from '../../Support/geospatial/field-gates'
import { parseGates } from '../../Support/herding/moves/inputs'
import { withHoldingLock } from '../../Support/herding/moves/scope'
import { holdingsForAction, reachCovers, refuseHolding } from '../../Support/holding-request'
import { isSameOriginRequest, sameOriginRejection } from '../../Support/sameOrigin'
import { userFromNativeRequest } from '../../Support/session'
import { parseStrictFiniteNumber } from '../../Support/validation-guards'

const PRIVATE_JSON = { 'Cache-Control': 'private, no-store', 'Vary': 'Cookie, Authorization' }

/** Why a gate was not recorded; the fields page says each in the farmer's language. */
const REFUSALS = {
  gate_position: 'position must be a latitude and longitude, such as 52.60050, 10.00200.',
  gate_other: 'to_field_id must be another field in use on this holding.',
  gate_unsurveyed: 'Import the boundary of both fields first: a gate is placed on their outlines.',
  gate_far: `A gate lies within ${GATE_REACH_M} m of both outlines.`,
  gate_width: 'width_m must be more than 0 and at most 200.',
  gate_full: `A field has at most ${MAX_GATES} gates.`,
} as const

/**
 * `POST /api/dashboard/fields/{id}/gates`
 *
 * Record a gate between two fields at a place on the ground, or remove one
 * with `remove`. Herd drives are only planned through recorded gates.
 */
export default new Action({
  name: 'FieldGateAction',
  description: 'Record or remove a gate between two fields',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()
    await rateLimit('field-gate', 60).per('minute')

    const farmer = await userFromNativeRequest(request as unknown as { headers: Headers })
    if (!farmer?.id)
      return wantsHtml(request) ? seeOther('/login', request) : Response.json({ ok: false, message: 'Sign in required.' }, { status: 401, headers: PRIVATE_JSON })

    const access = await holdingsForAction(request, farmer, 'fields:write')
    if (!access.ok)
      return refuseHolding(access, request, '/dashboard?e=noholding', PRIVATE_JSON)
    const fieldId = holdingId(request.getParam('id'))
    const field = fieldId && await Field.where('id', fieldId).whereIn('farm_id', access.reach.map(holding => holding.id)).first() as any
    if (!fieldId || !field?.id || !reachCovers(access.reach, Number(field.farm_id), fieldId))
      return wantsHtml(request) ? seeOther('/dashboard/fields?e=notfound', request) : Response.json({ ok: false, message: 'Field not found.' }, { status: 404, headers: PRIVATE_JSON })

    const farmId = Number(field.farm_id)
    const refuse = (code: keyof typeof REFUSALS) => wantsHtml(request)
      ? seeOther(`/dashboard/fields?farm=${farmId}&e=${code}`, request)
      : Response.json({ ok: false, code, message: REFUSALS[code] }, { status: 422, headers: PRIVATE_JSON })
    /** Read the list again under the lock, so two people adding a gate both keep theirs. */
    const change = (edit: (gates: ReturnType<typeof parseGates>) => ReturnType<typeof parseGates> | null) => withHoldingLock(farmId, async () => {
      const now = await Field.where('id', fieldId).where('farm_id', farmId).first() as any
      const gates = edit(parseGates(now?.gates))
      if (!gates)
        return { ok: false }
      await Field.where('id', fieldId).where('farm_id', farmId).update({ gates: JSON.stringify(gates) } as any)
      return { ok: true }
    })

    const remove = String(request.get('remove') ?? '').trim()
    if (remove) {
      const removed = await change(gates => gates.some(gate => gateKey(gate) === remove) ? gates.filter(gate => gateKey(gate) !== remove) : null)
      if (wantsHtml(request))
        return seeOther(`/dashboard/fields?farm=${farmId}&${removed.ok ? 'ok=gate_removed' : 'e=notfound'}`, request)
      return removed.ok
        ? Response.json({ ok: true }, { headers: PRIVATE_JSON })
        : Response.json({ ok: false, message: 'Gate not found.' }, { status: 404, headers: PRIVATE_JSON })
    }

    const otherId = holdingId(request.get('to_field_id'))
    const other = otherId && otherId !== fieldId ? await Field.where('id', otherId).where('farm_id', farmId).where('status', 'active').first() as any : null
    if (!other?.id)
      return refuse('gate_other')
    const place = readPosition(request.get('position'))
    if (!place)
      return refuse('gate_position')
    const widthRaw = request.get('width_m')
    const widthM = widthRaw === undefined || widthRaw === null || String(widthRaw).trim() === '' ? undefined : parseStrictFiniteNumber(widthRaw, { min: 0.1, max: 200 })
    if (widthM === null)
      return refuse('gate_width')
    const [survey, otherSurvey] = [surveyOf(field), surveyOf(other)]
    if (!survey || !otherSurvey)
      return refuse('gate_unsurveyed')
    const onMap = gateOnField(place, survey)
    if ([survey, otherSurvey].some(outline => metresToOutline(place, outline.ring) > GATE_REACH_M) || Object.values(onMap).some(value => value < 0 || value > 1))
      return refuse('gate_far')

    const label = String(request.get('label') ?? '').trim().slice(0, 80)
    const gate = { toFieldId: otherId!, ...onMap, ...(widthM !== undefined ? { widthM } : {}), ...(label ? { label } : {}) }
    const added = await change(gates => gates.length < MAX_GATES ? [...gates.filter(item => gateKey(item) !== gateKey(gate)), gate] : null)
    if (!added.ok)
      return refuse('gate_full')
    return wantsHtml(request)
      ? seeOther(`/dashboard/fields?farm=${farmId}&ok=gate_added`, request)
      : Response.json({ ok: true, data: { fieldId, key: gateKey(gate), ...gate } }, { status: 201, headers: PRIVATE_JSON })
  },
})
