import { Buffer } from 'node:buffer'
import { Action } from '@stacksjs/actions'
import { db } from '@stacksjs/database'
import { boxOf, groundOf } from '../../Support/aerial/ground'
import { markedPhotoFile, propertyFromAbove } from '../../Support/aerial/property'
import { holdingId } from '../../Support/farmer-ownership'
import type { HoldingPermission, HoldingReach } from '../../Support/holding-request'
import { holdingsForAction, refuseHolding } from '../../Support/holding-request'
import { userFromNativeRequest } from '../../Support/session'
import { fillPlaceholders, formatFigure, pageTranslations } from '../../Support/translations'

/** The aerial photos of a holding, as they came and marked up. */

const PRIVATE_JSON = { 'Cache-Control': 'private, no-store', 'Vary': 'Cookie, Authorization' }
const missing = () => Response.json({ ok: false, message: 'No aerial photo here.' }, { status: 404, headers: PRIVATE_JSON })

/** For a list of holdings, sharp on a dense screen. */
const SMALL_WIDTH = 360

interface Found { part: string, content: string, farmId: number, name: string, fieldIds: number[] | null }

/** The stored photo, when it shows a field this person may see. */
async function photoWithin(request: RequestInstance, permission: HoldingPermission): Promise<Found | Response> {
  const farmer = await userFromNativeRequest(request as unknown as { headers: Headers, url: string })
  if (!farmer?.id)
    return Response.json({ ok: false, message: 'Sign in required.' }, { status: 401, headers: PRIVATE_JSON })
  const access = await holdingsForAction(request, farmer, permission)
  if (!access.ok)
    return refuseHolding(access, request, '/dashboard?e=noholding', PRIVATE_JSON)
  const id = holdingId(request.getParam('id'))
  const row = id === null
    ? undefined
    : await db.selectFrom('farm_aerials').select(['farm_id', 'part', 'content_base64']).where('id', '=', id).where('outcome', '=', 'picture')
        .where('farm_id', 'in', access.reach.map(holding => holding.id)).executeTakeFirst()
  const holding: HoldingReach | undefined = row && access.reach.find(item => item.id === Number(row.farm_id))
  if (!row || !holding || !boxOf(row.part))
    return missing()
  if (holding.fieldIds !== null) {
    const part = (await groundOf(holding.id)).find(item => item.key === row.part)
    if (!part?.fields.some(field => holding.fieldIds!.includes(field.id)))
      return missing()
  }
  return { part: String(row.part), content: String(row.content_base64), farmId: holding.id, name: holding.name, fieldIds: holding.fieldIds }
}

/** `GET /api/aerials/{id}` */
export const AerialPhotoAction = new Action({
  name: 'AerialPhotoAction',
  description: 'An aerial photo of the ground a holding\'s fields lie on',
  method: 'GET',

  async handle(request: RequestInstance) {
    // It also lies under the replays, which people who fly or herd may watch.
    const found = await photoWithin(request, { any: ['fields:read', 'flights:read', 'herding:read'] })
    if (found instanceof Response)
      return found
    const photo = new Uint8Array(Buffer.from(found.content, 'base64'))
    const small = request.get('size') === 'small'
    return new Response(small ? new Uint8Array(await new Bun.Image(photo).resize(SMALL_WIDTH).jpeg({ quality: 78 }).bytes()) : photo, {
      headers: {
        'Content-Type': 'image/jpeg',
        // A newer photo gets an id of its own.
        'Cache-Control': 'private, max-age=604800, immutable',
        'Vary': 'Cookie, Authorization',
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': 'default-src \'none\'; sandbox',
      },
    })
  },
})

/** `GET /api/aerials/{id}/marked` */
export const AerialMarkedAction = new Action({
  name: 'AerialMarkedAction',
  description: 'The same photo with the fields outlined and named, as one file to keep or print',
  method: 'GET',

  async handle(request: RequestInstance) {
    const found = await photoWithin(request, 'fields:read')
    if (found instanceof Response)
      return found
    const marked = (await propertyFromAbove(found.farmId, { fields: found.fieldIds, detections: [], herds: false })).find(item => item.key === found.part)
    if (!marked?.photo)
      return missing()
    const copy = pageTranslations()
    const file = markedPhotoFile(marked, found.content, {
      title: found.name,
      credit: fillPlaceholders(copy.aerial.creditLine, { credit: marked.photo.credit, licence: marked.photo.licence }),
      hectares: value => `${formatFigure(value)} ha`,
    })
    return new Response(file, {
      headers: {
        ...PRIVATE_JSON,
        'Content-Type': 'image/svg+xml; charset=utf-8',
        'Content-Disposition': `attachment; filename="${found.name.normalize('NFKD').replace(/[^\w-]+/g, '-').replace(/^-+|-+$/g, '').toLowerCase() || 'property'}.svg"`,
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': 'default-src \'none\'; img-src data:; style-src \'unsafe-inline\'; sandbox',
      },
    })
  },
})
