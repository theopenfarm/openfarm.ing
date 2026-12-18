import { Action } from '@stacksjs/actions'
import { db } from '@stacksjs/database'
import { rateLimit } from '@stacksjs/router'
import Field from '../../Models/Field'
import { detectionsFor, farmIdsFor } from '../../Support/dashboard'
import { holdingId } from '../../Support/farmer-ownership'
import { seeOther, wantsHtml, withFarmQuery } from '../../Support/formResponse'
import { toSafeCsv } from '../../Support/interoperability'
import { isSameOriginRequest, sameOriginRejection } from '../../Support/sameOrigin'
import { userFromNativeRequest } from '../../Support/session'

const PRIVATE_JSON = { 'Cache-Control': 'private, no-store', 'Vary': 'Cookie, Authorization' }
const MAX_BULK = 100

/**
 * `POST /api/dashboard/detections/bulk`
 *
 * Bounded bulk resolve/dismiss/reopen for up to 100 detections owned by the
 * signed-in farmer, avoiding 100 individual clicks after a scouting flight.
 */
export const DetectionBulkAction = new Action({
  name: 'DetectionBulkAction',
  description: 'Bulk mark up to 100 owned detections as treated, dismissed, or open',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()

    await rateLimit('dashboard-detections-bulk', 30).per('minute')

    const farmer = await userFromNativeRequest(request as unknown as { headers: Headers })
    if (!farmer?.id)
      return wantsHtml(request) ? seeOther('/login', request) : new Response(null, { status: 401, headers: PRIVATE_JSON })

    const ownedIds = await farmIdsFor(Number(farmer.id))
    if (ownedIds.length === 0)
      return wantsHtml(request) ? seeOther('/dashboard?e=noholding', request) : Response.json({ ok: false, message: 'No holding found.' }, { status: 403, headers: PRIVATE_JSON })

    const requestedFarmId = holdingId(request.get('farm_id') ?? request.get('farm'))
    const redirectFarmId = requestedFarmId && ownedIds.includes(requestedFarmId) ? requestedFarmId : null
    const intent = String(request.get('intent') ?? '').trim().toLowerCase()
    const targetStatus = intent === 'treated' ? 'treated' : intent === 'dismiss' || intent === 'dismissed' ? 'dismissed' : intent === 'open' ? 'open' : null
    if (!targetStatus)
      return wantsHtml(request) ? seeOther(withFarmQuery('/dashboard/detections?e=unknown', redirectFarmId), request) : Response.json({ ok: false, message: 'Invalid intent.' }, { status: 422, headers: PRIVATE_JSON })

    const rawIds = request.get('detection_ids')
    const parsedList = Array.isArray(rawIds)
      ? rawIds
      : typeof rawIds === 'string'
        ? rawIds.split(',').map(v => v.trim()).filter(Boolean)
        : []

    const ids: number[] = []
    const seen = new Set<number>()
    for (const raw of parsedList.slice(0, MAX_BULK)) {
      const id = holdingId(raw)
      if (id !== null && !seen.has(id)) {
        seen.add(id)
        ids.push(id)
      }
    }

    if (ids.length === 0)
      return wantsHtml(request) ? seeOther(withFarmQuery('/dashboard/detections?e=notfound', redirectFarmId), request) : Response.json({ ok: false, message: 'Provide 1 to 100 valid detection IDs.' }, { status: 422, headers: PRIVATE_JSON })

    // Verify ownership via joined missions.farm_id before updating.
    const ownedRows = await db.selectFrom('detections')
      .innerJoin('missions', 'missions.id', '=', 'detections.mission_id')
      .select(['detections.id as id'])
      .where('missions.farm_id', 'in', ownedIds)
      .where('detections.id', 'in', ids)
      .execute() as Array<{ id?: unknown }>

    const verifiedIds = ownedRows.map(r => Number(r.id)).filter(n => Number.isSafeInteger(n) && n > 0)
    if (verifiedIds.length > 0) {
      await db.updateTable('detections')
        .set({ status: targetStatus } as any)
        .where('id', 'in', verifiedIds)
        .execute()
    }

    if (wantsHtml(request))
      return seeOther(withFarmQuery(`/dashboard/detections?ok=${targetStatus}`, redirectFarmId), request)

    return Response.json({ ok: true, updated: verifiedIds.length, status: targetStatus }, { headers: PRIVATE_JSON })
  },
})

/**
 * `GET /api/dashboard/detections/export`
 * Exports holding detections as formula-injection-safe CSV or GeoJSON.
 */
export const DetectionExportAction = new Action({
  name: 'DetectionExportAction',
  description: 'Export holding detections as formula-safe CSV or GeoJSON',
  method: 'GET',

  async handle(request: RequestInstance) {
    await rateLimit('dashboard-detections-export', 30).per('minute')
    const farmer = await userFromNativeRequest(request as unknown as { headers: Headers })
    if (!farmer?.id)
      return new Response(null, { status: 401, headers: PRIVATE_JSON })

    const ownedIds = await farmIdsFor(Number(farmer.id))
    const requestedFarmId = holdingId(request.get('farm') ?? request.get('farm_id'))
    const selectedFarmId = requestedFarmId && ownedIds.includes(requestedFarmId) ? requestedFarmId : (ownedIds[0] ?? null)
    if (!selectedFarmId)
      return Response.json({ ok: false, message: 'No holding found.' }, { status: 403, headers: PRIVATE_JSON })

    const rows = await detectionsFor(selectedFarmId)
    const format = String(request.get('format') ?? 'csv').toLowerCase()

    if (format === 'geojson') {
      const fields = await Field.where('farm_id', selectedFarmId).get() as any[]
      const coordsByFieldName = new Map<string, [number, number]>()
      for (const f of fields) {
        const lat = Number(f?.latitude)
        const lon = Number(f?.longitude)
        if (f?.name && Number.isFinite(lat) && Number.isFinite(lon) && (lat !== 0 || lon !== 0))
          coordsByFieldName.set(String(f.name), [lon, lat])
      }
      const geojson = {
        type: 'FeatureCollection',
        features: rows.map((r) => {
          const coords = coordsByFieldName.get(String(r.field ?? '')) ?? null
          return {
            type: 'Feature',
            properties: r,
            // RFC 7946 §3.2: use actual parcel centroid [lon, lat], or null when unlocated (never [0, 0] Null Island).
            geometry: coords ? { type: 'Point', coordinates: coords } : null,
          }
        }),
      }
      return Response.json(geojson, {
        headers: {
          ...PRIVATE_JSON,
          'Content-Disposition': `attachment; filename="detections-farm-${selectedFarmId}.geojson"`,
        },
      })
    }

    const csv = toSafeCsv(
      ['id', 'field', 'kind', 'label', 'severity', 'status', 'found_on'],
      rows.map(r => [r.id, r.field, r.kind, r.label, r.severity, r.status, r.foundOn]),
    )
    return new Response(csv, {
      status: 200,
      headers: {
        ...PRIVATE_JSON,
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="detections-farm-${selectedFarmId}.csv"`,
      },
    })
  },
})

export default DetectionBulkAction
