import { randomBytes, randomUUID } from 'node:crypto'
import { Action } from '@stacksjs/actions'
import type { WriteOf } from '@stacksjs/database'
import { db, sqliteWriteOptions } from '@stacksjs/database'
import { rateLimit } from '@stacksjs/router'
import Field from '../../Models/Field'
import { holdingId } from '../../Support/farmer-ownership'
import { seeOther, wantsHtml } from '../../Support/formResponse'
import type { LonLat, ParsedParcelImport } from '../../Support/geospatial/parcel-import'
import { surveyOf } from '../../Support/geospatial/field-gates'
import { clipRing } from '../../Support/geospatial/primitives'
import { fromFieldSpace, hasSelfIntersection, parseParcelBoundary, sameOutline, toFieldSpace } from '../../Support/geospatial/parcel-import'
import { readRequestTextUpload } from '../../Support/request-uploads'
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

/** The columns a surveyed parcel fills, holes included: they are places the aircraft keeps out of. */
function parcelColumns(parcel: ParsedParcelImport) {
  return {
    hectares: parcel.hectares,
    latitude: parcel.centroidLat,
    longitude: parcel.centroidLon,
    boundary: JSON.stringify(parcel.normalizedBoundary),
    world_geometry: JSON.stringify({ ring: parcel.ring, holes: parcel.holes, bbox: parcel.bbox }),
    exclusions: parcel.holes.map(hole => hole.map(point => toFieldSpace(point, parcel.bbox))) as unknown[],
  }
}

/**
 * A field's new outline, with its gates and hand-drawn no-fly areas kept where
 * they are on the ground. Those are stored as places on the field's own map,
 * which the new outline stretches, so each goes back to longitude and latitude
 * and is placed again. A no-fly area that reaches over the edge keeps the part
 * on the map: dropping it whole would fly a drone into the rest of it.
 *
 * `dropped` counts what is lost, for the farmer to be told: what lies off the
 * new map, and everything when the old outline was never surveyed.
 */
function replacedOutline(existing: { world_geometry?: unknown, gates?: unknown, exclusions?: unknown }, parcel: ParsedParcelImport) {
  const parse = (raw: unknown): any => {
    try {
      return typeof raw === 'string' ? JSON.parse(raw) : raw
    }
    catch {
      return null
    }
  }
  const old = parse(existing.world_geometry)
  const from = old?.bbox as [number, number, number, number]
  const surveyed = Array.isArray(from) && from.length === 4 && from.every(Number.isFinite)
  const again = (point: LonLat): LonLat => toFieldSpace(fromFieldSpace(point, from), parcel.bbox)
  const onMap = (point: LonLat) => point.every(value => value >= 0 && value <= 1)
  let dropped = 0
  const list = (raw: unknown): any[] => {
    const items = raw === null || raw === undefined || raw === '' ? [] : parse(raw)
    if (surveyed && Array.isArray(items))
      return items
    dropped += Array.isArray(items) ? items.length : 1
    return []
  }
  const gates = list(existing.gates)
    .map((gate) => {
      const [x, y] = again([Number(gate?.x), Number(gate?.y)])
      return { ...gate, x, y }
    })
    .filter((gate) => {
      const kept = onMap([gate.x, gate.y])
      dropped += kept ? 0 : 1
      return kept
    })
  // The holes of the old outline go with it; the new one brings its own.
  const oldHoles: LonLat[][] = surveyed && Array.isArray(old.holes) ? old.holes.map((hole: LonLat[]) => hole.map(point => toFieldSpace(point, from))) : []
  const isOldHole = (ring: LonLat[]) => oldHoles.some(hole => hole.length === ring.length && hole.every((point, i) => Math.hypot(point[0] - ring[i]![0], point[1] - ring[i]![1]) < 1e-6))
  const drawn = list(existing.exclusions)
    .map(item => Array.isArray(item) ? { ring: item } : item)
    .filter(item => !(Array.isArray(item?.ring) && isOldHole(item.ring)))
    .flatMap((item) => {
      const ring = Array.isArray(item?.ring) ? clipRing(item.ring.map(again), [0, 0, 1, 1]) : []
      dropped += ring.length > 0 ? 0 : 1
      return ring.length > 0 ? [{ ...item, ring }] : []
    })
  const columns = parcelColumns(parcel)
  return { columns: { ...columns, exclusions: JSON.stringify([...columns.exclusions, ...drawn]), gates: JSON.stringify(gates) }, dropped }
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
    const crop = String(request.get('crop') ?? '').trim().slice(0, 80)
    const hectares = fieldHectares(request.get('hectares'))
    if (name.length < 2 || !crop || hectares === null)
      return wantsHtml(request) ? seeOther(`/dashboard/fields?farm=${farm.id}&e=invalid`, request) : Response.json({ ok: false, message: `Provide a field name, its crop and hectares between 0.01 and ${MAX_HECTARES}.` }, { status: 422, headers: PRIVATE_JSON })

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
  description: 'Update crop, status, hectares, boundary, exclusions, or gates of a field',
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
    let dropped = 0
    const geoUpload = await readRequestTextUpload(request, 'boundary_file', ['geometry'])
    if (geoUpload.present || geoUpload.tooLarge) {
      const parsed = geoUpload.tooLarge
        ? { ok: false as const, code: 'too_large' as const, error: 'Boundary file exceeds 512 KB.' }
        : parseParcelBoundary(geoUpload.text, String(existing.name))
      const refusal = !parsed.ok
        ? { code: parsed.code, message: parsed.error }
        : parsed.parcels.length !== 1 ? { code: 'one_only', message: 'A field has one boundary. Send exactly one polygon.' } : null
      if (refusal) {
        return wantsHtml(request)
          ? seeOther(`/dashboard/fields?farm=${existing.farm_id}&e=geo_${refusal.code}`, request)
          : Response.json({ ok: false, code: refusal.code, message: refusal.message }, { status: 422, headers: PRIVATE_JSON })
      }
      if (parsed.ok) {
        const outline = replacedOutline(existing, parsed.parcels[0]!)
        dropped = outline.dropped
        Object.assign(patch, { ...outline.columns, ...patch })
      }
    }
    if (!Object.keys(patch).length)
      return Response.json({ ok: false, message: 'Supply a field change.' }, { status: 422, headers: PRIVATE_JSON })
    const changed = await db.transaction(async () => {
      const farmId = Number(existing.farm_id)
      await db.updateTable('farms').set({ id: farmId }).where('id', '=', farmId).execute()
      // A new outline moves the ground under a flight or drive already planned on it.
      const leavesUse = patch.status === 'archived' || patch.status === 'fallow'
      if (leavesUse || patch.boundary !== undefined) {
        const flight = await db.selectFrom('missions').select('id').where('farm_id', '=', farmId).where('field_id', '=', fieldId)
          .where('status', 'in', ['scheduled', 'flying', 'processing']).executeTakeFirst()
        const moves = await db.selectFrom('herd_moves').selectAll().where('farm_id', '=', farmId)
          .where('status', 'in', ['planned', 'authorised', 'flying']).execute()
        const occupied = await db.selectFrom('herds').select('id').where('farm_id', '=', farmId).where('field_id', '=', fieldId)
          .where('status', 'in', ['grazing', 'moving']).executeTakeFirst()
        if (flight || (leavesUse && occupied) || moves.some((m: any) => {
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
    if (!changed && wantsHtml(request))
      return seeOther(`/dashboard/fields?farm=${existing.farm_id}&e=in_use`, request)
    if (!changed)
      return Response.json({ ok: false, message: 'Resolve pending flights, herd movements and occupancy before changing the field.' }, { status: 409, headers: PRIVATE_JSON })

    if (wantsHtml(request))
      return seeOther(`/dashboard/fields?farm=${existing.farm_id}&ok=${dropped > 0 ? 'field_outline_dropped' : 'field_updated'}`, request)

    return Response.json({ ok: true, id: fieldId, updated: patch, ...(dropped > 0 ? { dropped } : {}) }, { headers: PRIVATE_JSON })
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

    const geoUpload = await readRequestTextUpload(request, 'boundary_file', ['geometry', 'geojson', 'kml'])
    const crop = String(request.get('crop') ?? '').trim().slice(0, 80)
    if (!crop && !geoUpload.tooLarge)
      return wantsHtml(request) ? seeOther(`/dashboard/fields?farm=${farm.id}&e=invalid`, request) : Response.json({ ok: false, message: 'Name the crop on these fields.' }, { status: 422, headers: PRIVATE_JSON })
    const parsed = geoUpload.tooLarge
      ? { ok: false as const, code: 'too_large' as const, error: 'Boundary file exceeds 512 KB.' }
      : parseParcelBoundary(geoUpload.text, String(request.get('name') ?? 'Imported Parcel'))
    if (!parsed.ok)
      return wantsHtml(request) ? seeOther(`/dashboard/fields?farm=${farm.id}&e=geo_${parsed.code}`, request) : Response.json({ ok: false, code: parsed.code, message: parsed.error }, { status: 422, headers: PRIVATE_JSON })

    // Every new parcel or none: the batch is written in one transaction. A
    // parcel the holding already has is left as it is, so sending the same
    // file twice does not double the farm.
    const { imported, skipped } = await inTransaction(async (trx) => {
      const nowIso = new Date().toISOString()
      const rows: Array<{ id: number, name: string, hectares: number, centroidLat: number, centroidLon: number }> = []
      const already: Array<{ name: string, fieldId: number }> = []
      const known = (await trx.selectFrom('fields').select(['id', 'world_geometry']).where('farm_id', '=', farm.id).execute())
        .flatMap((field) => {
          const survey = surveyOf(field)
          return survey ? [{ id: Number(field.id), ring: survey.ring }] : []
        })
      for (const parcel of parsed.parcels) {
        const same = known.find(field => sameOutline(field.ring, parcel.ring))
        if (same) {
          already.push({ name: parcel.name, fieldId: same.id })
          continue
        }
        const columns = parcelColumns(parcel)
        const values: WriteOf<'fields'> = {
          ...columns,
          uuid: randomUUID(),
          farm_id: farm.id,
          name: parcel.name,
          slug: slugify(parcel.name),
          crop,
          status: 'active',
          exclusions: JSON.stringify(columns.exclusions),
          gates: '[]',
        }
        const created = await trx.insertInto('fields').values({ ...values, created_at: nowIso, updated_at: nowIso }).returning(['id']).executeTakeFirst()
        if (!created?.id)
          throw new Error('The parcel insert returned no row')
        known.push({ id: Number(created.id), ring: parcel.ring })
        rows.push({
          id: Number(created.id),
          name: parcel.name,
          hectares: parcel.hectares,
          centroidLat: parcel.centroidLat,
          centroidLon: parcel.centroidLon,
        })
      }
      return { imported: rows, skipped: already }
    }, sqliteWriteOptions())

    if (wantsHtml(request))
      return seeOther(`/dashboard/fields?farm=${farm.id}&${imported.length === 0 ? 'e=geo_duplicate' : skipped.length > 0 ? 'ok=geo_imported_some' : 'ok=geo_imported'}`, request)

    return Response.json({ ok: true, count: imported.length, data: imported, skipped }, { status: imported.length > 0 ? 201 : 200, headers: PRIVATE_JSON })
  },
})

export default FieldCreateAction
