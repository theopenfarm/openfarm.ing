import { randomBytes, randomUUID } from 'node:crypto'
import { Action } from '@stacksjs/actions'
import type { WriteOf } from '@stacksjs/database'
import { db, sqliteWriteOptions } from '@stacksjs/database'
import { rateLimit } from '@stacksjs/router'
import Field from '../../Models/Field'
import { holdingId } from '../../Support/farmer-ownership'
import { seeOther, wantsHtml } from '../../Support/formResponse'
import { hasSelfIntersection, parseParcelBoundary } from '../../Support/geospatial/parcel-import'
import { holdingForAction, holdingsForAction, reachCovers, refuseHolding } from '../../Support/holding-request'
import { isSameOriginRequest, sameOriginRejection } from '../../Support/sameOrigin'
import { userFromNativeRequest } from '../../Support/session'
import { inTransaction } from '../../Support/transaction'
import { MAX_HECTARES, parseStrictFiniteNumber } from '../../Support/validation-guards'

const PRIVATE_JSON = { 'Cache-Control': 'private, no-store', 'Vary': 'Cookie, Authorization' }

function slugify(input: string): string {
  const base = input.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'field'
  return `${base}-${randomBytes(4).toString('hex')}`
}

/** A field's area to the hundredth of a hectare it is stored in, or `null` when it is not a possible one. */
function fieldHectares(raw: unknown): number | null {
  const hectares = parseStrictFiniteNumber(raw, { min: 0.01, max: MAX_HECTARES })
  return hectares === null ? null : Math.round(hectares * 100) / 100
}

export const FieldCreateAction = new Action({
  name: 'FieldCreateAction',
  description: 'Create a new field parcel on a holding',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()
    await rateLimit('field-create', 60).per('minute')

    const farmer = await userFromNativeRequest(request as unknown as { headers: Headers })
    if (!farmer?.id)
      return wantsHtml(request) ? seeOther('/login', request) : Response.json({ ok: false, message: 'Sign in required.' }, { status: 401, headers: PRIVATE_JSON })

    const access = await holdingForAction(request, farmer, 'fields:write')
    if (!access.ok)
      return refuseHolding(access, request, '/dashboard?e=noholding', PRIVATE_JSON)
    const { farm } = access

    const name = String(request.get('name') ?? '').trim().slice(0, 160)
    const crop = String(request.get('crop') ?? 'Winter wheat').trim().slice(0, 80) || 'Winter wheat'
    const hectares = fieldHectares(request.get('hectares'))
    if (name.length < 2 || hectares === null)
      return wantsHtml(request) ? seeOther(`/dashboard/fields?farm=${farm.id}&e=invalid`, request) : Response.json({ ok: false, message: `Provide a field name and hectares between 0.01 and ${MAX_HECTARES}.` }, { status: 422, headers: PRIVATE_JSON })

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
      hectares,
      status: 'active',
      ...(latitude !== null ? { latitude } : {}),
      ...(longitude !== null ? { longitude } : {}),
      // Not drawn yet: importing the parcel sets it.
      boundary: '[]',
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
  description: 'Update crop, status, hectares, exclusions, or gates of a field',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()
    await rateLimit('field-update', 60).per('minute')

    const farmer = await userFromNativeRequest(request as unknown as { headers: Headers })
    if (!farmer?.id)
      return wantsHtml(request) ? seeOther('/login', request) : Response.json({ ok: false, message: 'Sign in required.' }, { status: 401, headers: PRIVATE_JSON })

    const access = await holdingsForAction(request, farmer, 'fields:write')
    if (!access.ok)
      return refuseHolding(access, request, '/dashboard?e=noholding', PRIVATE_JSON)
    const fieldId = holdingId(request.getParam('id') ?? request.get('field_id'))
    if (!fieldId)
      return wantsHtml(request) ? seeOther('/dashboard/fields?e=notfound', request) : Response.json({ ok: false, message: 'Field not found.' }, { status: 404, headers: PRIVATE_JSON })

    const existing = await Field.where('id', fieldId).whereIn('farm_id', access.reach.map(holding => holding.id)).first() as any
    if (!existing?.id || !reachCovers(access.reach, Number(existing.farm_id), fieldId))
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
      const ha = fieldHectares(hectaresRaw)
      if (ha === null) {
        return wantsHtml(request)
          ? seeOther(`/dashboard/fields?farm=${existing.farm_id}&e=invalid`, request)
          : Response.json({ ok: false, message: `Field hectares must be between 0.01 and ${MAX_HECTARES}.` }, { status: 422, headers: PRIVATE_JSON })
      }
      patch.hectares = ha
    }

    try {
      const farmIdForCheck = Number(existing.farm_id)
      const MAX_GATES = 32
      const MAX_EXCLUSIONS = 32
      const MAX_RING_VERTICES = 256
      for (const key of ['exclusions', 'gates']) {
        const raw = request.get(key)
        if (raw == null)
          continue
        const items = typeof raw === 'string' ? JSON.parse(raw) : raw
        if (!Array.isArray(items))
          throw new RangeError()
        const coordinate = (v: number) => Number.isFinite(v) && v >= 0 && v <= 1
        if (key === 'gates') {
          if (items.length > MAX_GATES)
            throw new RangeError()
          const targetIds = new Set<number>()
          const sanitizedGates: Array<{ toFieldId: number, x: number, y: number, widthM?: number, label?: string }> = []
          for (const item of items) {
            const to = Number(item?.to_field_id ?? item?.toFieldId)
            const width = item?.width_m ?? item?.widthM
            if (
              !Number.isSafeInteger(to)
              || to <= 0
              || to === fieldId
              || !coordinate(item?.x)
              || !coordinate(item?.y)
              || (width != null && (!Number.isFinite(Number(width)) || Number(width) <= 0 || Number(width) > 200))
            ) {
              throw new RangeError()
            }
            targetIds.add(to)
            sanitizedGates.push({
              toFieldId: to,
              x: Number(item.x),
              y: Number(item.y),
              ...(width != null ? { widthM: Number(width) } : {}),
              ...(typeof item.label === 'string' && item.label.trim() ? { label: item.label.trim().slice(0, 80) } : {}),
            })
          }
          if (targetIds.size > 0) {
            const validTargets = await Field.where('farm_id', farmIdForCheck)
              .where('status', 'active')
              .whereIn('id', [...targetIds])
              .get()
            if (validTargets.length !== targetIds.size)
              throw new RangeError()
          }
          patch[key] = JSON.stringify(sanitizedGates)
        }
        else {
          if (items.length > MAX_EXCLUSIONS)
            throw new RangeError()
          const sanitizedExclusions: Array<{ ring: [number, number][], label?: string }> = []
          for (const item of items) {
            const ring = item?.ring ?? item
            if (
              !Array.isArray(ring)
              || ring.length < 3
              || ring.length > MAX_RING_VERTICES
              || !ring.every(p => Array.isArray(p) && p.length === 2 && p.every(coordinate))
              || hasSelfIntersection(ring)
            ) {
              throw new RangeError()
            }
            sanitizedExclusions.push({
              ring: ring.map((p: [number, number]) => [Number(p[0]), Number(p[1])]),
              ...(typeof item?.label === 'string' && item.label.trim() ? { label: item.label.trim().slice(0, 80) } : {}),
            })
          }
          patch[key] = JSON.stringify(sanitizedExclusions)
        }
      }
    }
    catch {
      return Response.json({ ok: false, message: 'Verify gate destinations, coordinates, widths and exclusion rings.' }, { status: 422, headers: PRIVATE_JSON })
    }
    if (!Object.keys(patch).length)
      return Response.json({ ok: false, message: 'Supply a field change.' }, { status: 422, headers: PRIVATE_JSON })
    const changed = await db.transaction(async () => {
      const farmId = Number(existing.farm_id)
      await db.updateTable('farms').set({ id: farmId }).where('id', '=', farmId).execute()
      if (patch.status === 'archived' || patch.status === 'fallow') {
        const flight = await db.selectFrom('missions').select('id').where('farm_id', '=', farmId).where('field_id', '=', fieldId)
          .where('status', 'in', ['scheduled', 'flying', 'processing']).executeTakeFirst()
        const moves = await db.selectFrom('herd_moves').selectAll().where('farm_id', '=', farmId)
          .where('status', 'in', ['planned', 'authorised', 'flying']).execute()
        const occupied = await db.selectFrom('herds').select('id').where('farm_id', '=', farmId).where('field_id', '=', fieldId)
          .where('status', 'in', ['grazing', 'moving']).executeTakeFirst()
        if (flight || occupied || moves.some((m: any) => {
          if (m.from_field_id === fieldId || m.to_field_id === fieldId)
            return true
          try {
            return JSON.parse(m.corridor).fieldPath.includes(fieldId)
          }
          catch {
            return true
          }
        }))
          return null
      }
      return db.updateTable('fields').set(patch as any).where('id', '=', fieldId)
        .where('farm_id', '=', farmId).returning(['id']).executeTakeFirst()
    }, sqliteWriteOptions())
    if (!changed)
      return Response.json({ ok: false, message: 'Resolve pending flights, herd movements and occupancy before changing the field.' }, { status: 409, headers: PRIVATE_JSON })

    if (wantsHtml(request))
      return seeOther(`/dashboard/fields?farm=${existing.farm_id}&ok=field_updated`, request)

    return Response.json({ ok: true, id: fieldId, updated: patch }, { headers: PRIVATE_JSON })
  },
})

export const FieldGeoImportAction = new Action({
  name: 'FieldGeoImportAction',
  description: 'Import GeoJSON or KML parcel boundaries (IACS/InVeKoS) as fields',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()
    await rateLimit('field-geo-import', 30).per('minute')

    const farmer = await userFromNativeRequest(request as unknown as { headers: Headers })
    if (!farmer?.id)
      return wantsHtml(request) ? seeOther('/login', request) : Response.json({ ok: false, message: 'Sign in required.' }, { status: 401, headers: PRIVATE_JSON })

    const access = await holdingForAction(request, farmer, 'fields:write')
    if (!access.ok)
      return refuseHolding(access, request, '/dashboard?e=noholding', PRIVATE_JSON)
    const { farm } = access

    const rawBoundary = String(request.get('geometry') ?? request.get('geojson') ?? request.get('kml') ?? '')
    const defaultCrop = String(request.get('crop') ?? 'Winter wheat').trim().slice(0, 80) || 'Winter wheat'
    const parsed = parseParcelBoundary(rawBoundary, String(request.get('name') ?? 'Imported Parcel'))
    if (!parsed.ok)
      return wantsHtml(request) ? seeOther(`/dashboard/fields?farm=${farm.id}&e=geo`, request) : Response.json({ ok: false, message: parsed.error }, { status: 422, headers: PRIVATE_JSON })

    // Every parcel or none: the batch is written in one transaction.
    const imported = await inTransaction(async (trx) => {
      const nowIso = new Date().toISOString()
      const rows: Array<{ id: number, name: string, hectares: number, centroidLat: number, centroidLon: number }> = []
      for (const parcel of parsed.parcels) {
        const values: WriteOf<'fields'> = {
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
          world_geometry: JSON.stringify({ ring: parcel.ring, holes: parcel.holes, bbox: parcel.bbox }),
          exclusions: JSON.stringify(parcel.holes.map(hole => hole.map(([x, y]) => [
            (x - parcel.bbox[0]) / (parcel.bbox[2] - parcel.bbox[0]) * 0.92 + 0.04,
            (parcel.bbox[3] - y) / (parcel.bbox[3] - parcel.bbox[1]) * 0.92 + 0.04,
          ]))),
          gates: '[]',
        }
        const created = await trx.insertInto('fields').values({ ...values, created_at: nowIso, updated_at: nowIso }).returning(['id']).executeTakeFirst()
        if (!created?.id)
          throw new Error('The parcel insert returned no row')
        rows.push({
          id: Number(created.id),
          name: parcel.name,
          hectares: parcel.hectares,
          centroidLat: parcel.centroidLat,
          centroidLon: parcel.centroidLon,
        })
      }
      return rows
    }, sqliteWriteOptions())

    if (wantsHtml(request))
      return seeOther(`/dashboard/fields?farm=${farm.id}&ok=geo_imported`, request)

    return Response.json({ ok: true, count: imported.length, data: imported }, { status: 201, headers: PRIVATE_JSON })
  },
})

export default FieldCreateAction
