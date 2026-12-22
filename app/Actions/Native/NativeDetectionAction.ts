import { Action } from '@stacksjs/actions'
import { rateLimit } from '@stacksjs/router'
import { updateDetections } from '../../Support/detection-workflow'
import { holdingId } from '../../Support/farmer-ownership'
import { holdingsForAction } from '../../Support/holding-request'
import { isSameOriginRequest, sameOriginRejection } from '../../Support/sameOrigin'
import { userFromNativeRequest } from '../../Support/session'

const PRIVATE_JSON = { 'Cache-Control': 'private, no-store', 'Vary': 'Authorization, Cookie' }
const ALLOWED_INTENTS = new Set(['treated', 'dismiss', 'reopen'])

export default new Action({
  name: 'NativeDetectionAction',
  description: 'Update detection status from native desktop or mobile apps',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()

    await rateLimit('native-detection-resolve', 120).per('minute')

    const farmer = await userFromNativeRequest(request as unknown as { headers: Headers })
    if (!farmer?.id)
      return Response.json({ ok: false, message: 'Sign in required to update detections.' }, { status: 401, headers: PRIVATE_JSON })

    const access = await holdingsForAction(request, farmer, 'detections:write')
    if (!access.ok)
      return Response.json({ ok: false, message: access.message }, { status: access.status, headers: PRIVATE_JSON })

    const detectionId = holdingId(request.getParam('id') ?? request.get('detection_id'))
    if (detectionId === null)
      return Response.json({ ok: false, message: 'Invalid detection id.' }, { status: 422, headers: PRIVATE_JSON })

    const intent = String(request.get('intent') ?? 'treated').trim().toLowerCase()
    if (!ALLOWED_INTENTS.has(intent))
      return Response.json({ ok: false, message: 'Invalid detection status intent.' }, { status: 422, headers: PRIVATE_JSON })

    const status = intent === 'reopen'
      ? 'open'
      : intent === 'dismiss' ? 'dismissed' : 'treated'

    const result = await updateDetections(access.reach, [detectionId], status)
    if (!result.matched)
      return Response.json({ ok: false, message: 'Detection not found.' }, { status: 404, headers: PRIVATE_JSON })

    return Response.json({ ok: true, id: detectionId, status }, { headers: PRIVATE_JSON })
  },
})
