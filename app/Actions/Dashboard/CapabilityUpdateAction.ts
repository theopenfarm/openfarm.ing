import { Action } from '@stacksjs/actions'
import { isUniqueViolation } from '@stacksjs/orm'
import { rateLimit } from '@stacksjs/router'
import FarmCapability from '../../Models/FarmCapability'
import Field from '../../Models/Field'
import { requiresVisit } from '../../Support/capabilities'
import { features } from '../../Support/content/features'
import { farmFor, farmIdsFor } from '../../Support/dashboard'
import { holdingId } from '../../Support/farmer-ownership'
import { seeOther, withFarmQuery } from '../../Support/formResponse'
import { isSameOriginRequest, sameOriginRejection } from '../../Support/sameOrigin'
import { userFromRequest } from '../../Support/session'

const ALLOWED_INTENTS = new Set(['enable', 'pause', 'disable'])

/**
 * Switch a capability on, pause it, or change how often it is flown.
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
    const primaryFarm = await farmFor(Number(farmer.id), requestedFarmId)
    if (!primaryFarm?.id)
      return seeOther('/dashboard?e=noholding', request)

    let targetFarmId = Number(primaryFarm.id)
    const slug = String(request.get('slug') ?? '').trim()
    if (!features.some(feature => feature.slug === slug))
      return seeOther(withFarmQuery('/dashboard/capabilities?e=unknown', targetFarmId), request)

    const intent = String(request.get('intent') ?? 'enable').trim().toLowerCase()
    if (!ALLOWED_INTENTS.has(intent))
      return seeOther(withFarmQuery('/dashboard/capabilities?e=unknown', targetFarmId), request)

    const cadence = clampCadence(request.get('cadence_days'))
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
        .first()
      if (!ownedField?.id)
        return seeOther(withFarmQuery('/dashboard/capabilities?e=field', targetFarmId), request)

      requestedFieldId = Number(ownedField.id)
      targetFarmId = Number((ownedField as any).farm_id)
    }

    const existing = await FarmCapability
      .where('farm_id', targetFarmId)
      .where('feature_slug', slug)
      .first()

    if (intent === 'disable') {
      if (existing?.id)
        await FarmCapability.where('id', Number(existing.id)).where('farm_id', targetFarmId).delete()

      return seeOther(withFarmQuery('/dashboard/capabilities?ok=off', targetFarmId), request)
    }

    if (intent === 'pause' && existing?.status !== 'active')
      return seeOther(withFarmQuery('/dashboard/capabilities?e=unknown', targetFarmId), request)

    const resolveStatus = (row: any, nextFieldId: number | null): string => {
      const rowFieldId: number | null = row?.field_id != null ? Number(row.field_id) : null
      const scopeWithinApproval = rowFieldId === null || (nextFieldId !== null && nextFieldId === rowFieldId)
      const alreadyApproved = (row?.status === 'active' || row?.status === 'paused') && scopeWithinApproval
      return intent === 'pause'
        ? 'paused'
        : requiresVisit(slug) && !alreadyApproved ? 'requested' : 'active'
    }

    const existingFieldId: number | null = existing?.field_id != null ? Number(existing.field_id) : null
    let fieldId: number | null = existingFieldId
    if (hasFieldParam)
      fieldId = requestedFieldId

    let status = resolveStatus(existing, fieldId)

    const payload = {
      farm_id: targetFarmId,
      field_id: fieldId,
      feature_slug: slug,
      status,
      cadence_days: cadence,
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
      const raced = await FarmCapability.where('farm_id', targetFarmId).where('feature_slug', slug).first()
      if (raced?.id) {
        // Re-evaluate approval against the winning row so a race never downgrades an already-approved capability.
        const racedFieldId: number | null = hasFieldParam ? requestedFieldId : (raced.field_id != null ? Number(raced.field_id) : null)
        status = resolveStatus(raced, racedFieldId)
        await FarmCapability.where('id', Number(raced.id)).where('farm_id', targetFarmId).update({
          ...payload,
          field_id: racedFieldId,
          status,
        } as any)
      }
    }

    return seeOther(withFarmQuery(`/dashboard/capabilities?ok=${status}`, targetFarmId), request)
  },
})

function clampCadence(raw: unknown): number {
  const days = Number(raw)
  if (!Number.isFinite(days))
    return 14

  return Math.min(180, Math.max(3, Math.round(days)))
}
