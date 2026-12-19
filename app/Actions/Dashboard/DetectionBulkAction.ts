import { Action } from '@stacksjs/actions'
import { coordinates, detectionIds, detectionStatus, updateDetections } from '../../Support/detection-workflow'
import { rateLimit } from '@stacksjs/router'
import Field from '../../Models/Field'
import { detectionsFor, farmIdsFor } from '../../Support/dashboard'
import { holdingId } from '../../Support/farmer-ownership'
import { seeOther, wantsHtml, withFarmQuery } from '../../Support/formResponse'
import { toSafeCsv } from '../../Support/interoperability'
import { isSameOriginRequest, sameOriginRejection } from '../../Support/sameOrigin'
import { userFromNativeRequest } from '../../Support/session'

const PRIVATE_JSON = { 'Cache-Control': 'private, no-store', 'Vary': 'Cookie, Authorization' }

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
    const targetStatus = detectionStatus(intent)
    if (!targetStatus)
      return wantsHtml(request) ? seeOther(withFarmQuery('/dashboard/detections?e=unknown', redirectFarmId), request) : Response.json({ ok: false, message: 'Invalid intent.' }, { status: 422, headers: PRIVATE_JSON })

    const rawIds = request.get('detection_ids')
    const parsedList = Array.isArray(rawIds)
      ? rawIds
      : typeof rawIds === 'string'
        ? rawIds.split(',').map(v => v.trim()).filter(Boolean)
        : []

    const ids = detectionIds(parsedList)
    if (ids.length === 0)
      return wantsHtml(request) ? seeOther(withFarmQuery('/dashboard/detections?e=notfound', redirectFarmId), request) : Response.json({ ok: false, message: 'Provide 1 to 100 valid detection IDs.' }, { status: 422, headers: PRIVATE_JSON })

    if (requestedFarmId && !redirectFarmId)
      return Response.json({ ok: false, message: 'Holding out of scope.' }, { status: 403, headers: PRIVATE_JSON })
    const result = await updateDetections(redirectFarmId ? [redirectFarmId] : ownedIds, ids, targetStatus)
    if (!result.matched)
      return wantsHtml(request) ? seeOther(withFarmQuery('/dashboard/detections?e=notfound', redirectFarmId), request)
        : Response.json({ ok: false, ...result }, { status: 404, headers: PRIVATE_JSON })

    if (wantsHtml(request))
      return seeOther(withFarmQuery(`/dashboard/detections?ok=${targetStatus}&updated=${result.updated}&skipped=${result.skipped}`, redirectFarmId), request)

    return Response.json({ ok: true, ...result, status: targetStatus }, { headers: PRIVATE_JSON })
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
    if (requestedFarmId !== null && !ownedIds.includes(requestedFarmId))
      return Response.json({ ok: false, message: 'Specified holding is not in scope.' }, { status: 403, headers: PRIVATE_JSON })
    const selectedFarmId = requestedFarmId ?? (ownedIds[0] ?? null)
    if (!selectedFarmId)
      return Response.json({ ok: false, message: 'No holding found.' }, { status: 403, headers: PRIVATE_JSON })

    const rows = await detectionsFor(selectedFarmId, 10_000)
    const format = String(request.get('format') ?? 'csv').toLowerCase()

    if (format === 'geojson') {
      const fields = await Field.where('farm_id', selectedFarmId).get() as any[]
      const centroids = new Map(fields.map(f => [Number(f.id), coordinates(f.latitude, f.longitude)]))
      const geojson = {
        type: 'FeatureCollection',
        features: rows.map((r) => {
          const coords = r.coordinates ?? centroids.get(r.fieldId) ?? null
          return {
            type: 'Feature',
            properties: { ...r, precision: r.coordinates ? 'detection' : coords ? 'field_centroid' : 'unknown' },
            // RFC 7946 §3.2: use actual parcel centroid [lon, lat], or null when unlocated (never [0, 0] Null Island).
            geometry: coords ? { type: 'Point', coordinates: coords } : null,
          }
        }),
      }
      return new Response(JSON.stringify(geojson), {
        status: 200,
        headers: {
          ...PRIVATE_JSON,
          'Content-Type': 'application/geo+json; charset=utf-8',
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
