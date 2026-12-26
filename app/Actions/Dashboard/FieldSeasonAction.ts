import { Action } from '@stacksjs/actions'
import { rateLimit } from '@stacksjs/router'
import { deleteSeason, readSeason, saveSeason } from '../../Support/agronomy/field-seasons'
import { accessibleFarmsFor, scopedFieldIds } from '../../Support/dashboard'
import { holdingId } from '../../Support/farmer-ownership'
import { seeOther, wantsHtml } from '../../Support/formResponse'
import { isSameOriginRequest, sameOriginRejection } from '../../Support/sameOrigin'
import { userFromNativeRequest } from '../../Support/session'

const PRIVATE_JSON = { 'Cache-Control': 'private, no-store', 'Vary': 'Cookie, Authorization' }
const PAGE = '/dashboard/seasons'

const REFUSALS = {
  invalid: { status: 422, message: 'Provide a harvest year, a crop, and figures of zero or more.' },
  exists: { status: 409, message: 'This field already has that crop in that year.' },
  notfound: { status: 404, message: 'Field or season not found.' },
} as const

function refuse(request: RequestInstance, reason: keyof typeof REFUSALS, farmId?: number): Response {
  if (wantsHtml(request))
    return seeOther(`${PAGE}?${farmId ? `farm=${farmId}&` : ''}e=${reason}`, request)
  return Response.json({ ok: false, message: REFUSALS[reason].message }, { status: REFUSALS[reason].status, headers: PRIVATE_JSON })
}

/** The holding named in the request and the fields on it this person may edit, or the answer that refuses them. */
async function editor(request: RequestInstance): Promise<{ farmId: number, fieldIds: number[] | null } | Response> {
  if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
    return sameOriginRejection()
  await rateLimit('field-season', 60).per('minute')
  const farmer = await userFromNativeRequest(request as unknown as { headers: Headers })
  if (!farmer?.id)
    return wantsHtml(request) ? seeOther('/login', request) : Response.json({ ok: false, message: 'Sign in required.' }, { status: 401, headers: PRIVATE_JSON })
  const farmId = holdingId(request.get('farm_id'))
  const farm = (await accessibleFarmsFor(Number(farmer.id), farmer.email, farmer.emailVerified)).find(holding => holding.id === farmId)
  // A grant for some fields is enough for the seasons of those fields.
  const fieldIds = scopedFieldIds(farm, 'fields:write')
  if (!farm || fieldIds?.length === 0)
    return refuse(request, 'notfound')
  return { farmId: farm.id, fieldIds }
}

export const SeasonSaveAction = new Action({
  name: 'SeasonSaveAction',
  description: 'Add a crop season to a field, or change one',
  method: 'POST',

  async handle(request: RequestInstance) {
    const access = await editor(request)
    if (access instanceof Response)
      return access
    const values = readSeason(key => request.get(key))
    if (!values)
      return refuse(request, 'invalid', access.farmId)
    const param = request.getParam('id')
    const seasonId = holdingId(param)
    const fieldId = holdingId(request.get('field_id'))
    const target = param != null ? (seasonId ? { seasonId } : null) : (fieldId ? { fieldId } : null)
    const outcome = target ? await saveSeason(access.farmId, access.fieldIds, target, values) : 'notfound'
    if (outcome !== 'saved')
      return refuse(request, outcome, access.farmId)
    return wantsHtml(request) ? seeOther(`${PAGE}?farm=${access.farmId}&ok=saved`, request) : Response.json({ ok: true }, { headers: PRIVATE_JSON })
  },
})

export const SeasonDeleteAction = new Action({
  name: 'SeasonDeleteAction',
  description: 'Delete a crop season from a field',
  method: 'POST',

  async handle(request: RequestInstance) {
    const access = await editor(request)
    if (access instanceof Response)
      return access
    const seasonId = holdingId(request.getParam('id'))
    if (!seasonId || !await deleteSeason(access.farmId, access.fieldIds, seasonId))
      return refuse(request, 'notfound', access.farmId)
    return wantsHtml(request) ? seeOther(`${PAGE}?farm=${access.farmId}&ok=deleted`, request) : Response.json({ ok: true }, { headers: PRIVATE_JSON })
  },
})
