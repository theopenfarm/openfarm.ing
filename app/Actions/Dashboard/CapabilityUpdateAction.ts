import { Action } from '@stacksjs/actions'
import { isUniqueViolation } from '@stacksjs/orm'
import { rateLimit } from '@stacksjs/router'
import FarmCapability from '../../Models/FarmCapability'
import Field from '../../Models/Field'
import { capabilityCadence, capabilityStatus, disabledScope } from '../../Support/capabilities'
import { features } from '../../Support/content/features'
import { farmFor, farmIdsFor } from '../../Support/dashboard'
import { holdingId } from '../../Support/farmer-ownership'
import { seeOther, withFarmQuery } from '../../Support/formResponse'
import { isSameOriginRequest, sameOriginRejection } from '../../Support/sameOrigin'
import { userFromRequest } from '../../Support/session'

const ALLOWED_INTENTS = new Set(['enable', 'pause', 'disable'])

/**
 * Switch a capability on, pause it, switch it off, or change how often it is flown.
 *
 * Preserves ops approval across pause/resume, distinguishes omitted `field_id`
 * from an explicit clear back to the whole holding, rejects invalid non-empty
 * `field_id` values instead of widening scope, and validates `intent`.
 */
export default new Action({
  name: 'CapabilityUpdateAction',
  description: 'Enable, pause or reschedule a capability for the farmer’s holding',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()

    await rateLimit('capability-update', 60).per('minute')

    const farmer = await userFromRequest(request as unknown as { headers: Headers })
    if (!farmer?.id)
      return seeOther('/login', request)

    const ownedIds = await farmIdsFor(Number(farmer.id))
    if (ownedIds.length === 0)
      return seeOther('/dashboard?e=noholding', request)

    const requestedFarmId = holdingId(request.get('farm_id'))
    if (request.get('farm_id') != null && (!requestedFarmId || !ownedIds.includes(requestedFarmId)))
      return seeOther('/dashboard?e=noholding', request)
    const primaryFarm = await farmFor(Number(farmer.id), requestedFarmId)
    if (!primaryFarm?.id)
      return seeOther('/dashboard?e=noholding', request)

    const targetFarmId = Number(primaryFarm.id)
    const slug = String(request.get('slug') ?? '').trim()
    if (!features.some(feature => feature.slug === slug))
      return seeOther(withFarmQuery('/dashboard/capabilities?e=unknown', targetFarmId), request)

    const intent = String(request.get('intent') ?? 'enable').trim().toLowerCase()
    if (!ALLOWED_INTENTS.has(intent))
      return seeOther(withFarmQuery('/dashboard/capabilities?e=unknown', targetFarmId), request)

    const rawField = request.get('field_id')
    const hasFieldParam = rawField !== undefined && rawField !== null
    const rawFieldStr = hasFieldParam ? String(rawField).trim() : ''

    let requestedFieldId: number | null = null
    if (hasFieldParam && rawFieldStr !== '' && rawFieldStr.toLowerCase() !== 'all') {
      const parsedFieldId = holdingId(rawFieldStr)
      if (parsedFieldId === null)
        return seeOther(withFarmQuery('/dashboard/capabilities?e=field', targetFarmId), request)

      const ownedField = await Field
        .where('id', parsedFieldId)
        .whereIn('farm_id', ownedIds)
        .where('status', 'active')
        .first()
      if (!ownedField?.id || Number((ownedField as any).farm_id) !== targetFarmId)
        return seeOther(withFarmQuery('/dashboard/capabilities?e=field', targetFarmId), request)

      requestedFieldId = Number(ownedField.id)
    }

    const findScopedCapability = async (scopeFieldId: number | null) => {
      const q = FarmCapability.where('farm_id', targetFarmId).where('feature_slug', slug)
      if (scopeFieldId !== null)
        return await q.where('field_id', scopeFieldId).first()
      return await q.whereNull('field_id').first()
    }

    const existing = await findScopedCapability(requestedFieldId)
    // A field override inherits the on-site approval of its holding-wide row.
    const holdingWide = requestedFieldId === null ? null : await findScopedCapability(null)

    if (intent === 'disable') {
      // Kept as `disabled`, so its cadence, schedule and approval survive.
      if (existing?.id && existing.status !== 'disabled')
        await FarmCapability.where('id', Number(existing.id)).where('farm_id', targetFarmId).update(disabledScope(existing, new Date()) as any)

      return seeOther(withFarmQuery('/dashboard/capabilities?ok=off', targetFarmId), request)
    }

    if (intent === 'pause' && existing?.status !== 'active')
      return seeOther(withFarmQuery('/dashboard/capabilities?e=unknown', targetFarmId), request)

    const nextIntent = intent === 'pause' ? 'pause' : 'enable'
    const fieldId = requestedFieldId
    let status = capabilityStatus(slug, nextIntent, existing, holdingWide)

    const payload = {
      farm_id: targetFarmId,
      field_id: fieldId,
      feature_slug: slug,
      status,
      cadence_days: capabilityCadence(request.get('cadence_days'), nextIntent, existing),
    } as any

    try {
      if (existing?.id)
        await FarmCapability.where('id', Number(existing.id)).where('farm_id', targetFarmId).update(payload)
      else
        await FarmCapability.create(payload)
    }
    catch (error) {
      if (!isUniqueViolation(error))
        throw error
      const raced = await findScopedCapability(fieldId)
      if (!raced?.id)
        throw error
      // Re-evaluate approval against the winning row so a race never downgrades an already-approved capability.
      status = capabilityStatus(slug, nextIntent, raced, holdingWide)
      await FarmCapability.where('id', Number(raced.id)).where('farm_id', targetFarmId).update({
        ...payload,
        status,
        cadence_days: capabilityCadence(request.get('cadence_days'), nextIntent, raced),
      } as any)
    }

    return seeOther(withFarmQuery(`/dashboard/capabilities?ok=${status}`, targetFarmId), request)
  },
})
