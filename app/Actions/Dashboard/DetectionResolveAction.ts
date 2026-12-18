import { Action } from '@stacksjs/actions'
import { rateLimit } from '@stacksjs/router'
import Detection from '../../Models/Detection'
import Mission from '../../Models/Mission'
import { farmIdsFor } from '../../Support/dashboard'
import { holdingId } from '../../Support/farmer-ownership'
import { seeOther, withFarmQuery } from '../../Support/formResponse'
import { isSameOriginRequest, sameOriginRejection } from '../../Support/sameOrigin'
import { userFromRequest } from '../../Support/session'

const ALLOWED_INTENTS = new Set(['treated', 'dismiss', 'reopen'])

/**
 * Close a finding, or put it back on the list, across any owned holding.
 */
export default new Action({
  name: 'DetectionResolveAction',
  description: 'Mark one of the farmer’s detections resolved, or reopen it',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()

    await rateLimit('detection-resolve', 120).per('minute')

    const farmer = await userFromRequest(request as unknown as { headers: Headers })
    if (!farmer?.id)
      return seeOther('/login', request)

    const ownedIds = await farmIdsFor(Number(farmer.id))
    if (ownedIds.length === 0)
      return seeOther('/dashboard?e=noholding', request)

    const requestedFarmId = holdingId(request.get('farm_id') ?? request.get('farm'))
    const redirectFarmId = requestedFarmId && ownedIds.includes(requestedFarmId) ? requestedFarmId : null

    const detectionId = holdingId(request.get('detection_id'))
    if (detectionId === null)
      return seeOther(withFarmQuery('/dashboard/detections?e=unknown', redirectFarmId), request)

    const intent = String(request.get('intent') ?? 'treated').trim().toLowerCase()
    if (!ALLOWED_INTENTS.has(intent))
      return seeOther(withFarmQuery('/dashboard/detections?e=unknown', redirectFarmId), request)

    const detection = await Detection.where('id', detectionId).first()
    if (!detection?.id)
      return seeOther(withFarmQuery('/dashboard/detections?e=notfound', redirectFarmId), request)

    const flight = await Mission
      .where('id', Number((detection as any).mission_id))
      .whereIn('farm_id', ownedIds)
      .first()

    if (!flight?.id)
      return seeOther(withFarmQuery('/dashboard/detections?e=notfound', redirectFarmId), request)

    const targetFarmId = Number((flight as any).farm_id ?? 0) || redirectFarmId
    const status = intent === 'reopen'
      ? 'open'
      : intent === 'dismiss' ? 'dismissed' : 'treated'

    await Detection.where('id', Number(detection.id)).update({ status } as any)

    return seeOther(withFarmQuery(`/dashboard/detections?ok=${status}`, targetFarmId), request)
  },
})
