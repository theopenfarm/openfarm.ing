import { Action } from '@stacksjs/actions'
import { rateLimit } from '@stacksjs/router'
import { detectionStatus, updateDetections } from '../../Support/detection-workflow'
import { holdingId } from '../../Support/farmer-ownership'
import { seeOther, withFarmQuery } from '../../Support/formResponse'
import { holdingsForAction } from '../../Support/holding-request'
import { isSameOriginRequest, sameOriginRejection } from '../../Support/sameOrigin'
import { userFromRequest } from '../../Support/session'

/**
 * Close a finding, or put it back on the list, on any holding this person may triage.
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

    const access = await holdingsForAction(request, farmer, 'detections:write')
    if (!access.ok)
      return seeOther('/dashboard?e=noholding', request)
    const redirectFarmId = access.requestedFarmId

    const detectionId = holdingId(request.get('detection_id'))
    if (detectionId === null)
      return seeOther(withFarmQuery('/dashboard/detections?e=unknown', redirectFarmId), request)

    const intent = String(request.get('intent') ?? 'treated').trim().toLowerCase()
    const status = detectionStatus(intent)
    if (!status)
      return seeOther(withFarmQuery('/dashboard/detections?e=unknown', redirectFarmId), request)

    const result = await updateDetections(access.reach, [detectionId], status)
    return seeOther(withFarmQuery(result.matched ? `/dashboard/detections?ok=${status}` : '/dashboard/detections?e=notfound', redirectFarmId), request)
  },
})
