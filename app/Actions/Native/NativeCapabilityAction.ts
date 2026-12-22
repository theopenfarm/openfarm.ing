import { Action } from '@stacksjs/actions'
import { isUniqueViolation } from '@stacksjs/orm'
import { rateLimit } from '@stacksjs/router'
import FarmCapability from '../../Models/FarmCapability'
import Field from '../../Models/Field'
import { capabilityCadence, capabilityStatus, disabledScope } from '../../Support/capabilities'
import { features } from '../../Support/content/features'
import { holdingId } from '../../Support/farmer-ownership'
import { holdingsForAction, reachCovers } from '../../Support/holding-request'
import { isSameOriginRequest, sameOriginRejection } from '../../Support/sameOrigin'
import { userFromNativeRequest } from '../../Support/session'

const PRIVATE_JSON = { 'Cache-Control': 'private, no-store', 'Vary': 'Authorization, Cookie' }
const ALLOWED_INTENTS = new Set(['enable', 'pause', 'disable'])

export default new Action({
  name: 'NativeCapabilityAction',
  description: 'Enable, pause, or disable a farm capability from native apps',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()

    await rateLimit('native-capability-update', 60).per('minute')

    const farmer = await userFromNativeRequest(request as unknown as { headers: Headers })
    if (!farmer?.id)
      return Response.json({ ok: false, message: 'Sign in required to update capabilities.' }, { status: 401, headers: PRIVATE_JSON })

    const access = await holdingsForAction(request, farmer, 'flights:write')
    if (!access.ok)
      return Response.json({ ok: false, message: access.message }, { status: access.status, headers: PRIVATE_JSON })

    const slug = String(request.get('slug') ?? '').trim()
    if (!features.some(feature => feature.slug === slug))
      return Response.json({ ok: false, message: 'Unknown capability.' }, { status: 422, headers: PRIVATE_JSON })

    const intent = String(request.get('intent') ?? 'enable').trim().toLowerCase()
    if (!ALLOWED_INTENTS.has(intent))
      return Response.json({ ok: false, message: 'Invalid intent.' }, { status: 422, headers: PRIVATE_JSON })

    const targetFarmId = access.reach[0]!.id
    const rawFieldId = request.get('field_id')
    const fieldId = rawFieldId !== undefined && rawFieldId !== null && String(rawFieldId).trim() !== ''
      ? holdingId(rawFieldId)
      : null
    if (rawFieldId !== undefined && rawFieldId !== null && String(rawFieldId).trim() !== '' && fieldId === null)
      return Response.json({ ok: false, message: 'Invalid field_id.' }, { status: 422, headers: PRIVATE_JSON })
    // Someone trusted with a few fields sets those, not the whole holding.
    if (!reachCovers(access.reach, targetFarmId, fieldId))
      return Response.json({ ok: false, message: 'Your access covers some fields only: name one of them in field_id.' }, { status: 403, headers: PRIVATE_JSON })
    if (fieldId !== null) {
      // An archived field takes no new work, as on the dashboard.
      const field = await Field.where('id', fieldId).where('farm_id', targetFarmId).where('status', 'active').first()
      if (!field?.id)
        return Response.json({ ok: false, message: 'Field is not an active field of this holding.' }, { status: 403, headers: PRIVATE_JSON })
    }

    const scopeQuery = (scopeFieldId: number | null = fieldId) => {
      const q = FarmCapability.where('farm_id', targetFarmId).where('feature_slug', slug)
      return scopeFieldId === null ? q.whereNull('field_id') : q.where('field_id', scopeFieldId)
    }

    const existing = await scopeQuery().first()
    // A field override inherits the on-site approval of its holding-wide row.
    const holdingWide = fieldId === null ? null : await scopeQuery(null).first()

    if (intent === 'disable') {
      // Kept as `disabled`, so its cadence, schedule and approval survive.
      if (existing?.id && existing.status !== 'disabled') {
        const offQ = FarmCapability.where('id', Number(existing.id)).where('farm_id', targetFarmId)
        await (fieldId === null ? offQ.whereNull('field_id') : offQ.where('field_id', fieldId)).update(disabledScope(existing, new Date()) as any)
      }
      return Response.json({ ok: true, slug, fieldId, status: 'off' }, { headers: PRIVATE_JSON })
    }

    if (intent === 'pause' && existing?.status !== 'active')
      return Response.json({ ok: false, message: 'Only active capabilities can be paused.' }, { status: 422, headers: PRIVATE_JSON })

    const nextIntent = intent === 'pause' ? 'pause' : 'enable'
    const status = capabilityStatus(slug, nextIntent, existing, holdingWide)
    const cadence = capabilityCadence(request.get('cadence_days'), nextIntent, existing)

    const payload = {
      farm_id: targetFarmId,
      field_id: fieldId,
      feature_slug: slug,
      status,
      cadence_days: cadence,
    } as any

    try {
      if (existing?.id) {
        const updQ = FarmCapability.where('id', Number(existing.id)).where('farm_id', targetFarmId)
        await (fieldId === null ? updQ.whereNull('field_id') : updQ.where('field_id', fieldId)).update(payload)
      }
      else {
        await FarmCapability.create(payload)
      }
    }
    catch (error) {
      if (!isUniqueViolation(error))
        throw error
      const raced = await scopeQuery().first()
      if (raced?.id) {
        const racedStatus = capabilityStatus(slug, nextIntent, raced, holdingWide)
        const racedPayload = {
          farm_id: targetFarmId,
          field_id: fieldId,
          feature_slug: slug,
          status: racedStatus,
          cadence_days: capabilityCadence(request.get('cadence_days'), nextIntent, raced),
        } as any
        const racedUpdQ = FarmCapability.where('id', Number(raced.id)).where('farm_id', targetFarmId)
        await (fieldId === null ? racedUpdQ.whereNull('field_id') : racedUpdQ.where('field_id', fieldId)).update(racedPayload)
        return Response.json({ ok: true, slug, fieldId, status: racedStatus }, { headers: PRIVATE_JSON })
      }
    }

    return Response.json({ ok: true, slug, fieldId, status }, { headers: PRIVATE_JSON })
  },
})
