import { Action } from '@stacksjs/actions'
import { isUniqueViolation } from '@stacksjs/orm'
import { rateLimit } from '@stacksjs/router'
import FarmCapability from '../../Models/FarmCapability'
import Field from '../../Models/Field'
import { requiresVisit } from '../../Support/capabilities'
import { features } from '../../Support/content/features'
import { farmFor, farmIdsFor } from '../../Support/dashboard'
import { holdingId } from '../../Support/farmer-ownership'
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

    const ownedIds = await farmIdsFor(Number(farmer.id))
    if (ownedIds.length === 0)
      return Response.json({ ok: false, message: 'This account has no holding yet.' }, { status: 403, headers: PRIVATE_JSON })

    const requestedFarmId = holdingId(request.get('farm_id'))
    const primaryFarm = await farmFor(Number(farmer.id), requestedFarmId)
    if (!primaryFarm?.id)
      return Response.json({ ok: false, message: 'This account has no holding yet.' }, { status: 403, headers: PRIVATE_JSON })

    const slug = String(request.get('slug') ?? '').trim()
    if (!features.some(feature => feature.slug === slug))
      return Response.json({ ok: false, message: 'Unknown capability.' }, { status: 422, headers: PRIVATE_JSON })

    const intent = String(request.get('intent') ?? 'enable').trim().toLowerCase()
    if (!ALLOWED_INTENTS.has(intent))
      return Response.json({ ok: false, message: 'Invalid intent.' }, { status: 422, headers: PRIVATE_JSON })

    const rawCadence = Number(request.get('cadence_days'))
    const cadence = Number.isFinite(rawCadence) ? Math.min(180, Math.max(3, Math.round(rawCadence))) : 14
    const targetFarmId = Number(primaryFarm.id)
    const rawFieldId = request.get('field_id')
    const fieldId = rawFieldId !== undefined && rawFieldId !== null && String(rawFieldId).trim() !== ''
      ? holdingId(rawFieldId)
      : null
    if (rawFieldId !== undefined && rawFieldId !== null && String(rawFieldId).trim() !== '' && fieldId === null)
      return Response.json({ ok: false, message: 'Invalid field_id.' }, { status: 422, headers: PRIVATE_JSON })
    if (fieldId !== null) {
      const field = await Field.where('id', fieldId).where('farm_id', targetFarmId).first()
      if (!field?.id)
        return Response.json({ ok: false, message: 'Field does not belong to this holding.' }, { status: 403, headers: PRIVATE_JSON })
    }

    const scopeQuery = () => {
      const q = FarmCapability.where('farm_id', targetFarmId).where('feature_slug', slug)
      return fieldId === null ? q.whereNull('field_id') : q.where('field_id', fieldId)
    }

    const existing = await scopeQuery().first()

    if (intent === 'disable') {
      if (existing?.id) {
        const delQ = FarmCapability.where('id', Number(existing.id)).where('farm_id', targetFarmId)
        await (fieldId === null ? delQ.whereNull('field_id') : delQ.where('field_id', fieldId)).delete()
      }
      return Response.json({ ok: true, slug, fieldId, status: 'off' }, { headers: PRIVATE_JSON })
    }

    if (intent === 'pause' && existing?.status !== 'active')
      return Response.json({ ok: false, message: 'Only active capabilities can be paused.' }, { status: 422, headers: PRIVATE_JSON })

    const alreadyApproved = existing?.status === 'active' || existing?.status === 'paused'
    const status = intent === 'pause'
      ? 'paused'
      : requiresVisit(slug) && !alreadyApproved ? 'requested' : 'active'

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
        const racedApproved = raced.status === 'active' || raced.status === 'paused'
        const racedStatus = intent === 'pause'
          ? 'paused'
          : requiresVisit(slug) && !racedApproved ? 'requested' : 'active'
        const racedPayload = {
          farm_id: targetFarmId,
          field_id: fieldId,
          feature_slug: slug,
          status: racedStatus,
          cadence_days: cadence,
        } as any
        const racedUpdQ = FarmCapability.where('id', Number(raced.id)).where('farm_id', targetFarmId)
        await (fieldId === null ? racedUpdQ.whereNull('field_id') : racedUpdQ.where('field_id', fieldId)).update(racedPayload)
        return Response.json({ ok: true, slug, fieldId, status: racedStatus }, { headers: PRIVATE_JSON })
      }
    }

    return Response.json({ ok: true, slug, fieldId, status }, { headers: PRIVATE_JSON })
  },
})
