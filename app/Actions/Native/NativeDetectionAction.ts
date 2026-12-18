import { Action } from '@stacksjs/actions'
import { rateLimit } from '@stacksjs/router'
import Detection from '../../Models/Detection'
import Mission from '../../Models/Mission'
import { farmIdsFor } from '../../Support/dashboard'
import { holdingId } from '../../Support/farmer-ownership'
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

    const ownedIds = await farmIdsFor(Number(farmer.id))
    if (ownedIds.length === 0)
      return Response.json({ ok: false, message: 'This account has no holding yet.' }, { status: 403, headers: PRIVATE_JSON })

    const detectionId = holdingId(request.getParam('id') ?? request.get('detection_id'))
    if (detectionId === null)
      return Response.json({ ok: false, message: 'Invalid detection id.' }, { status: 422, headers: PRIVATE_JSON })

    const intent = String(request.get('intent') ?? 'treated').trim().toLowerCase()
    if (!ALLOWED_INTENTS.has(intent))
      return Response.json({ ok: false, message: 'Invalid detection status intent.' }, { status: 422, headers: PRIVATE_JSON })

    const detection = await Detection.where('id', detectionId).first()
    if (!detection?.id)
      return Response.json({ ok: false, message: 'Detection not found.' }, { status: 404, headers: PRIVATE_JSON })

    const flight = await Mission
      .where('id', Number((detection as any).mission_id))
      .whereIn('farm_id', ownedIds)
      .first()

    if (!flight?.id)
      return Response.json({ ok: false, message: 'Detection not found.' }, { status: 404, headers: PRIVATE_JSON })

    const status = intent === 'reopen'
      ? 'open'
      : intent === 'dismiss' ? 'dismissed' : 'treated'

    await Detection.where('id', Number(detection.id)).update({ status } as any)

    return Response.json({ ok: true, id: Number(detection.id), status }, { headers: PRIVATE_JSON })
  },
})
