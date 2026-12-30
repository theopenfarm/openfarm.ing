import type { HoldingReach } from '../../Support/holding-request'
import { Action } from '@stacksjs/actions'
import { db } from '@stacksjs/database'
import { rateLimit } from '@stacksjs/router'
import { holdingId } from '../../Support/farmer-ownership'
import { addHandFinding, FINDING_SEVERITIES, HAND_FINDING_KINDS } from '../../Support/finding-photos'
import { readRequestPhoto } from '../../Support/request-uploads'
import { seeOther, wantsHtml, withFarmQuery } from '../../Support/formResponse'
import { holdingsForAction, reachCovers, refuseHolding } from '../../Support/holding-request'
import { isSameOriginRequest, sameOriginRejection } from '../../Support/sameOrigin'
import { userFromNativeRequest } from '../../Support/session'
import { backToDetections } from '../../Support/detection-list'
import { storedBytes } from '../../Support/stored-files'

const PRIVATE_JSON = { 'Cache-Control': 'private, no-store', 'Vary': 'Cookie, Authorization' }
const PAGE = '/dashboard/detections'

const REFUSALS = {
  invalid: { status: 422, message: 'Provide a field, a kind, a severity and a description of 2 to 160 characters.' },
  position: { status: 422, message: 'Provide both a latitude from -90 to 90 and a longitude from -180 to 180, or neither.' },
  photo: { status: 422, message: 'Provide the photo as a base64url-encoded JPEG of at most 750 KB.' },
  field: { status: 404, message: 'That field is not in use on this holding.' },
  photo_full: { status: 409, message: 'This holding has no room for more photos. Remove some, or add the finding without one.' },
  notfound: { status: 404, message: 'Finding not found on this holding.' },
} as const

function refuse(request: RequestInstance, reason: keyof typeof REFUSALS, farmId: number | null): Response {
  return wantsHtml(request)
    ? seeOther(withFarmQuery(`${PAGE}?e=${reason}`, farmId), request)
    : Response.json({ ok: false, message: REFUSALS[reason].message }, { status: REFUSALS[reason].status, headers: PRIVATE_JSON })
}

/** Null when no position was given, false when one was given that cannot be read. */
function readPosition(request: RequestInstance): { latitude: number, longitude: number } | null | false {
  const [lat, lon] = ['latitude', 'longitude'].map(key => String(request.get(key) ?? '').trim().replace(',', '.'))
  if (!lat && !lon)
    return null
  const latitude = Number(lat)
  const longitude = Number(lon)
  if (!lat || !lon || !Number.isFinite(latitude) || !Number.isFinite(longitude) || Math.abs(latitude) > 90 || Math.abs(longitude) > 180 || (latitude === 0 && longitude === 0))
    return false
  return { latitude, longitude }
}

/** `POST /api/dashboard/detections`: a finding somebody made on foot, with a photo if they took one. */
export const DetectionAddAction = new Action({
  name: 'DetectionAddAction',
  description: 'Add a finding by hand, with an optional photo',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()
    await rateLimit('detection-add', 30).per('minute')

    const farmer = await userFromNativeRequest(request as unknown as { headers: Headers })
    if (!farmer?.id)
      return wantsHtml(request) ? seeOther('/login', request) : Response.json({ ok: false, message: 'Sign in required.' }, { status: 401, headers: PRIVATE_JSON })
    const access = await holdingsForAction(request, farmer, 'detections:write')
    if (!access.ok)
      return refuseHolding(access, request, '/dashboard?e=noholding', PRIVATE_JSON)
    const holding = access.requestedFarmId === null ? access.reach[0]! : access.reach.find(item => item.id === access.requestedFarmId)!
    const farmId = holding.id

    const fieldId = holdingId(request.get('field_id'))
    const kind = HAND_FINDING_KINDS.find(value => value === request.get('kind'))
    const severity = FINDING_SEVERITIES.find(value => value === request.get('severity'))
    const label = String(request.get('label') ?? '').replace(/\s+/g, ' ').trim()
    if (!fieldId || !kind || !severity || label.length < 2 || label.length > 160)
      return refuse(request, 'invalid', farmId)
    if (!reachCovers(access.reach, farmId, fieldId))
      return refuse(request, 'field', farmId)
    const position = readPosition(request)
    if (position === false)
      return refuse(request, 'position', farmId)
    const uploadedPhoto = await readRequestPhoto(request)
    if (uploadedPhoto.present && !uploadedPhoto.bytes)
      return refuse(request, 'photo', farmId)

    const added = await addHandFinding(farmId, { fieldId, kind, severity, label, position }, uploadedPhoto.bytes)
    if (!added.ok)
      return refuse(request, added.reason, farmId)
    if (severity === 'high') {
      const { notifyHighSeverityFinding } = await import('../../Support/notifications/alerts')
      await notifyHighSeverityFinding({ farmId, findingId: added.id, fieldId, kind, severity, label, later: true })
    }
    return wantsHtml(request)
      ? seeOther(withFarmQuery(`${PAGE}?ok=added`, farmId), request)
      : Response.json({ ok: true, id: added.id }, { status: 201, headers: PRIVATE_JSON })
  },
})

/** The finding a photo hangs off, if this person's reach covers its field. */
async function coveredFinding(reach: readonly HoldingReach[], id: number | null): Promise<{ id: number, farmId: number } | null> {
  if (id === null || reach.length === 0)
    return null
  const row = await db.selectFrom('detections').select(['id', 'farm_id', 'field_id'])
    .where('id', '=', id).where('farm_id', 'in', reach.map(holding => holding.id)).executeTakeFirst()
  return row && reachCovers(reach, Number(row.farm_id), row.field_id === null ? null : Number(row.field_id))
    ? { id: Number(row.id), farmId: Number(row.farm_id) }
    : null
}

/** `GET /api/dashboard/detections/{id}/photo` */
export const DetectionPhotoAction = new Action({
  name: 'DetectionPhotoAction',
  description: 'Show the photo of a finding',
  method: 'GET',

  async handle(request: RequestInstance) {
    const farmer = await userFromNativeRequest(request as unknown as { headers: Headers })
    if (!farmer?.id)
      return new Response(null, { status: 401, headers: PRIVATE_JSON })
    const access = await holdingsForAction(request, farmer, 'detections:read')
    const finding = access.ok ? await coveredFinding(access.reach, holdingId(request.getParam('id'))) : null
    const photo = finding && await db.selectFrom('detection_photos').select(['content', 'content_base64'])
      .where('detection_id', '=', finding.id).where('farm_id', '=', finding.farmId).executeTakeFirst()
    const bytes = photo ? storedBytes(photo) : null
    if (!bytes)
      return Response.json({ ok: false, message: 'No such photo.' }, { status: 404, headers: PRIVATE_JSON })
    return new Response(bytes, {
      headers: {
        'Content-Type': 'image/jpeg',
        'Cache-Control': 'private, no-store',
        'Vary': 'Cookie, Authorization',
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': 'default-src \'none\'; sandbox',
      },
    })
  },
})

/** `POST /api/dashboard/detections/{id}/photo/remove`: a photo can show what it was not meant to, such as a passer-by. */
export const DetectionPhotoRemoveAction = new Action({
  name: 'DetectionPhotoRemoveAction',
  description: 'Delete the photo of a finding and keep the finding',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()
    await rateLimit('detection-photo-remove', 60).per('minute')
    const farmer = await userFromNativeRequest(request as unknown as { headers: Headers })
    if (!farmer?.id)
      return wantsHtml(request) ? seeOther('/login', request) : Response.json({ ok: false, message: 'Sign in required.' }, { status: 401, headers: PRIVATE_JSON })
    const access = await holdingsForAction(request, farmer, 'detections:write')
    if (!access.ok)
      return refuseHolding(access, request, '/dashboard?e=noholding', PRIVATE_JSON)
    const finding = await coveredFinding(access.reach, holdingId(request.getParam('id')))
    const removed = finding && await db.deleteFrom('detection_photos')
      .where('detection_id', '=', finding.id).where('farm_id', '=', finding.farmId).returning(['id']).executeTakeFirst()
    if (!finding || !removed)
      return refuse(request, 'notfound', access.requestedFarmId)
    return wantsHtml(request)
      ? seeOther(withFarmQuery(backToDetections(request, 'ok=photo_removed'), finding.farmId), request)
      : Response.json({ ok: true }, { headers: PRIVATE_JSON })
  },
})

export default DetectionAddAction
