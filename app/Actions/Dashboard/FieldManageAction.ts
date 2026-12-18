import { randomBytes, randomUUID } from 'node:crypto'
import { Action } from '@stacksjs/actions'
import { db } from '@stacksjs/database'
import { rateLimit } from '@stacksjs/router'
import Field from '../../Models/Field'
import { farmFor, farmIdsFor } from '../../Support/dashboard'
import { holdingId } from '../../Support/farmer-ownership'
import { seeOther, wantsHtml } from '../../Support/formResponse'
import { parseParcelBoundary } from '../../Support/geospatial/parcel-import'
import { isSameOriginRequest, sameOriginRejection } from '../../Support/sameOrigin'
import { userFromNativeRequest } from '../../Support/session'

const PRIVATE_JSON = { 'Cache-Control': 'private, no-store', 'Vary': 'Cookie, Authorization' }

function slugify(input: string): string {
  const base = input.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'field'
  return `${base}-${randomBytes(4).toString('hex')}`
}

export const FieldCreateAction = new Action({
  name: 'FieldCreateAction',
  description: 'Create a new field parcel on an owned holding',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()
    await rateLimit('field-create', 60).per('minute')

    const farmer = await userFromNativeRequest(request as unknown as { headers: Headers })
    if (!farmer?.id)
      return wantsHtml(request) ? seeOther('/login', request) : Response.json({ ok: false, message: 'Sign in required.' }, { status: 401, headers: PRIVATE_JSON })

    const farm = await farmFor(Number(farmer.id), holdingId(request.get('farm_id')))
    if (!farm?.id)
      return wantsHtml(request) ? seeOther('/dashboard?e=noholding', request) : Response.json({ ok: false, message: 'No holding in scope.' }, { status: 403, headers: PRIVATE_JSON })

    const name = String(request.get('name') ?? '').trim().slice(0, 160)
    const crop = String(request.get('crop') ?? 'Winter wheat').trim().slice(0, 80) || 'Winter wheat'
    const hectares = Number(request.get('hectares') ?? 0)
    if (name.length < 2 || !Number.isFinite(hectares) || hectares <= 0)
      return wantsHtml(request) ? seeOther(`/dashboard/fields?farm=${farm.id}&e=invalid`, request) : Response.json({ ok: false, message: 'Provide field name and positive hectares.' }, { status: 422, headers: PRIVATE_JSON })

    const latRaw = request.get('latitude')
    const lonRaw = request.get('longitude')
    const hasLat = latRaw !== undefined && latRaw !== null && String(latRaw).trim() !== ''
    const hasLon = lonRaw !== undefined && lonRaw !== null && String(lonRaw).trim() !== ''
    const latitude = hasLat ? Number(latRaw) : null
    const longitude = hasLon ? Number(lonRaw) : null
    if (
      (latitude !== null && (!Number.isFinite(latitude) || latitude < -90 || latitude > 90))
      || (longitude !== null && (!Number.isFinite(longitude) || longitude < -180 || longitude > 180))
    ) {
      return wantsHtml(request)
        ? seeOther(`/dashboard/fields?farm=${farm.id}&e=invalid`, request)
        : Response.json({ ok: false, message: 'latitude must be in [-90, 90] and longitude in [-180, 180].' }, { status: 422, headers: PRIVATE_JSON })
    }

    const created = await Field.create({
      farm_id: farm.id,
      name,
      slug: slugify(name),
      crop,
      hectares: Math.round(hectares * 100) / 100,
      status: 'active',
      ...(latitude !== null ? { latitude } : {}),
      ...(longitude !== null ? { longitude } : {}),
      boundary: JSON.stringify([[0.05, 0.05], [0.95, 0.05], [0.95, 0.95], [0.05, 0.95]]),
      exclusions: '[]',
      gates: '[]',
    } as any) as any

    if (wantsHtml(request))
      return seeOther(`/dashboard/fields?farm=${farm.id}&ok=field_created`, request)

    return Response.json({ ok: true, data: { id: Number(created?.id ?? 0), name, crop, hectares } }, { status: 201, headers: PRIVATE_JSON })
  },
})

export const FieldUpdateAction = new Action({
  name: 'FieldUpdateAction',
  description: 'Update crop, status, hectares, exclusions, or gates for an owned field',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()
    await rateLimit('field-update', 60).per('minute')

    const farmer = await userFromNativeRequest(request as unknown as { headers: Headers })
    if (!farmer?.id)
      return wantsHtml(request) ? seeOther('/login', request) : Response.json({ ok: false, message: 'Sign in required.' }, { status: 401, headers: PRIVATE_JSON })

    const ownedIds = await farmIdsFor(Number(farmer.id))
    const fieldId = holdingId(request.getParam('id') ?? request.get('field_id'))
    if (!fieldId || ownedIds.length === 0)
      return wantsHtml(request) ? seeOther('/dashboard/fields?e=notfound', request) : Response.json({ ok: false, message: 'Field not found.' }, { status: 404, headers: PRIVATE_JSON })

    const existing = await Field.where('id', fieldId).whereIn('farm_id', ownedIds).first() as any
    if (!existing?.id)
      return wantsHtml(request) ? seeOther('/dashboard/fields?e=notfound', request) : Response.json({ ok: false, message: 'Field not found.' }, { status: 404, headers: PRIVATE_JSON })

    const patch: Record<string, unknown> = {}
    const nameRaw = request.get('name')
    if (nameRaw !== undefined && nameRaw !== null && String(nameRaw).trim() !== '') {
      const name = String(nameRaw).trim()
      if (name.length < 2) {
        return wantsHtml(request)
          ? seeOther(`/dashboard/fields?farm=${existing.farm_id}&e=invalid`, request)
          : Response.json({ ok: false, message: 'Field name must be at least 2 characters.' }, { status: 422, headers: PRIVATE_JSON })
      }
      patch.name = name.slice(0, 160)
    }
    const cropRaw = request.get('crop')
    if (cropRaw !== undefined && cropRaw !== null && String(cropRaw).trim() !== '') {
      patch.crop = String(cropRaw).trim().slice(0, 80)
    }
    const statusRaw = request.get('status')
    if (statusRaw !== undefined && statusRaw !== null && String(statusRaw).trim() !== '') {
      const status = String(statusRaw).trim()
      if (!['active', 'fallow', 'archived'].includes(status)) {
        return wantsHtml(request)
          ? seeOther(`/dashboard/fields?farm=${existing.farm_id}&e=invalid`, request)
          : Response.json({ ok: false, message: 'Field status must be active, fallow, or archived.' }, { status: 422, headers: PRIVATE_JSON })
      }
      patch.status = status
    }
    const hectaresRaw = request.get('hectares')
    if (hectaresRaw !== undefined && hectaresRaw !== null && String(hectaresRaw).trim() !== '') {
      const ha = Number(hectaresRaw)
      if (!Number.isFinite(ha) || ha <= 0) {
        return wantsHtml(request)
          ? seeOther(`/dashboard/fields?farm=${existing.farm_id}&e=invalid`, request)
          : Response.json({ ok: false, message: 'Field hectares must be a positive finite number.' }, { status: 422, headers: PRIVATE_JSON })
      }
      patch.hectares = Math.round(ha * 100) / 100
    }

    if (Object.keys(patch).length > 0)
      await Field.where('id', fieldId).whereIn('farm_id', ownedIds).update(patch as any)

    if (wantsHtml(request))
      return seeOther(`/dashboard/fields?farm=${existing.farm_id}&ok=field_updated`, request)

    return Response.json({ ok: true, id: fieldId, updated: patch }, { headers: PRIVATE_JSON })
  },
})

export const FieldGeoImportAction = new Action({
  name: 'FieldGeoImportAction',
  description: 'Import GeoJSON or KML parcel boundaries (IACS/InVeKoS) into owned fields',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()
    await rateLimit('field-geo-import', 30).per('minute')

    const farmer = await userFromNativeRequest(request as unknown as { headers: Headers })
    if (!farmer?.id)
      return wantsHtml(request) ? seeOther('/login', request) : Response.json({ ok: false, message: 'Sign in required.' }, { status: 401, headers: PRIVATE_JSON })

    const farm = await farmFor(Number(farmer.id), holdingId(request.get('farm_id')))
    if (!farm?.id)
      return wantsHtml(request) ? seeOther('/dashboard?e=noholding', request) : Response.json({ ok: false, message: 'No holding in scope.' }, { status: 403, headers: PRIVATE_JSON })

    const rawBoundary = String(request.get('geometry') ?? request.get('geojson') ?? request.get('kml') ?? '')
    const defaultCrop = String(request.get('crop') ?? 'Winter wheat').trim().slice(0, 80) || 'Winter wheat'
    const parsed = parseParcelBoundary(rawBoundary, String(request.get('name') ?? 'Imported Parcel'))
    if (!parsed.ok)
      return wantsHtml(request) ? seeOther(`/dashboard/fields?farm=${farm.id}&e=geo`, request) : Response.json({ ok: false, message: parsed.error }, { status: 422, headers: PRIVATE_JSON })

    const runImport = async (trx?: any) => {
      const canUseTrx = Boolean(trx && typeof trx.insertInto === 'function')
      const nowIso = new Date().toISOString()
      const rows: Array<{ id: number, name: string, hectares: number, centroidLat: number, centroidLon: number }> = []
      for (const parcel of parsed.parcels) {
        const values = {
          uuid: randomUUID(),
          farm_id: farm.id,
          name: parcel.name,
          slug: slugify(parcel.name),
          crop: defaultCrop,
          hectares: parcel.hectares,
          status: 'active',
          latitude: parcel.centroidLat,
          longitude: parcel.centroidLon,
          boundary: JSON.stringify(parcel.normalizedBoundary),
          exclusions: '[]',
          gates: '[]',
        }
        const created = canUseTrx
          ? await trx.insertInto('fields').values({ ...values, created_at: nowIso, updated_at: nowIso }).returning(['id']).executeTakeFirst()
          : await Field.create(values as any) as any
        rows.push({
          id: Number(created?.id ?? 0),
          name: parcel.name,
          hectares: parcel.hectares,
          centroidLat: parcel.centroidLat,
          centroidLon: parcel.centroidLon,
        })
      }
      return rows
    }

    const imported = typeof (db as any).transaction === 'function'
      ? await (db as any).transaction(async (trx: any) => runImport(trx))
      : await runImport()

    if (wantsHtml(request))
      return seeOther(`/dashboard/fields?farm=${farm.id}&ok=geo_imported`, request)

    return Response.json({ ok: true, count: imported.length, data: imported }, { status: 201, headers: PRIVATE_JSON })
  },
})

export default FieldCreateAction
