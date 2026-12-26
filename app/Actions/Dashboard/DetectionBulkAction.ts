import { Action } from '@stacksjs/actions'
import { log } from '@stacksjs/logging'
import { closeOpenDetections, coordinates, detectionIds, detectionStatus, updateDetections } from '../../Support/detection-workflow'
import { backToDetections, detectionListState, hasUnreadableFilter } from '../../Support/detection-list'
import { rateLimit } from '@stacksjs/router'
import Field from '../../Models/Field'
import { everyDetectionFor } from '../../Support/dashboard'
import { seeOther, wantsHtml, withFarmQuery } from '../../Support/formResponse'
import { holdingId } from '../../Support/farmer-ownership'
import { holdingsForAction, noteRecordView, refuseHolding } from '../../Support/holding-request'
import { toSafeCsv } from '../../Support/interoperability'
import { isSameOriginRequest, sameOriginRejection } from '../../Support/sameOrigin'
import { userFromNativeRequest } from '../../Support/session'

const PRIVATE_JSON = { 'Cache-Control': 'private, no-store', 'Vary': 'Cookie, Authorization' }

/**
 * `POST /api/dashboard/detections/bulk`
 *
 * Bulk resolve/dismiss/reopen for up to 100 listed detections the signed-in
 * person may triage, avoiding 100 individual clicks after a scouting flight.
 * With `all_open_through` in place of a list, it closes every open detection
 * they may triage on the named holding up to that id, however many there are,
 * or those of them that match the filter in `list` (`field=3&severity=high`).
 */
export const DetectionBulkAction = new Action({
  name: 'DetectionBulkAction',
  description: 'Bulk mark listed owned detections as treated, dismissed or open, or close every open one',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()

    await rateLimit('dashboard-detections-bulk', 30).per('minute')

    const farmer = await userFromNativeRequest(request as unknown as { headers: Headers })
    if (!farmer?.id)
      return wantsHtml(request) ? seeOther('/login', request) : new Response(null, { status: 401, headers: PRIVATE_JSON })

    const access = await holdingsForAction(request, farmer, 'detections:write')
    if (!access.ok)
      return refuseHolding(access, request, '/dashboard?e=noholding', PRIVATE_JSON)
    const redirectFarmId = access.requestedFarmId
    const back = (outcome: string) => seeOther(withFarmQuery(backToDetections(request, outcome), redirectFarmId), request)
    const intent = String(request.get('intent') ?? '').trim().toLowerCase()
    const targetStatus = detectionStatus(intent)
    if (!targetStatus)
      return wantsHtml(request) ? back('e=unknown') : Response.json({ ok: false, message: 'Invalid intent.' }, { status: 422, headers: PRIVATE_JSON })

    if (request.get('all_open_through') != null) {
      const throughId = holdingId(request.get('all_open_through'))
      const holding = access.reach.find(item => item.id === redirectFarmId)
      const list = new URLSearchParams(String(request.get('list') ?? ''))
      if ((targetStatus !== 'treated' && targetStatus !== 'dismissed') || throughId === null || !holding || hasUnreadableFilter(list))
        return wantsHtml(request) ? back('e=unknown') : Response.json({ ok: false, message: 'Name one of your holdings, the newest detection to include, treated or dismissed, and in list only a field, kind and severity that exist.' }, { status: 422, headers: PRIVATE_JSON })
      const closed = await closeOpenDetections(holding, throughId, targetStatus, detectionListState(list).filter)
      return wantsHtml(request)
        ? back(`ok=${targetStatus}&updated=${closed.updated}&skipped=${closed.skipped}`)
        : Response.json({ ok: true, ...closed, status: targetStatus }, { headers: PRIVATE_JSON })
    }

    const rawIds = request.get('detection_ids')
    const parsedList = Array.isArray(rawIds)
      ? rawIds
      : typeof rawIds === 'string'
        ? rawIds.split(',').map(v => v.trim()).filter(Boolean)
        : []

    const ids = detectionIds(parsedList)
    if (ids.length === 0)
      return wantsHtml(request) ? back('e=notfound') : Response.json({ ok: false, message: 'Provide 1 to 100 valid detection IDs.' }, { status: 422, headers: PRIVATE_JSON })

    const result = await updateDetections(access.reach, ids, targetStatus)
    if (!result.matched)
      return wantsHtml(request) ? back('e=notfound')
        : Response.json({ ok: false, ...result }, { status: 404, headers: PRIVATE_JSON })

    if (wantsHtml(request))
      return back(`ok=${targetStatus}&updated=${result.updated}&skipped=${result.skipped}`)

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

    const access = await holdingsForAction(request, farmer, 'detections:read')
    if (!access.ok)
      return Response.json({ ok: false, message: access.message }, { status: access.status, headers: PRIVATE_JSON })
    const { id: selectedFarmId, fieldIds } = access.reach[0]!
    noteRecordView(access.reach, selectedFarmId, farmer)

    let rows: Awaited<ReturnType<typeof everyDetectionFor>>
    try {
      rows = await everyDetectionFor(selectedFarmId, fieldIds)
    }
    catch (error) {
      log.error(`[detections] export for farm ${selectedFarmId} failed: ${error instanceof Error ? error.message : String(error)}`)
      return Response.json({ ok: false, message: 'The findings could not be read. Nothing was exported; try again shortly.' }, { status: 503, headers: { ...PRIVATE_JSON, 'Retry-After': '30' } })
    }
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
