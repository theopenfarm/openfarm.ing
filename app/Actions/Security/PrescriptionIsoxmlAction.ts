import { Action } from '@stacksjs/actions'
import { approvedPrescription } from '../../Support/agronomy/applications'
import Field from '../../Models/Field'
import { generateSignedIsoxmlBundle } from '../../Support/agronomy/isoxml'
import { prescriptionShapefile } from '../../Support/agronomy/shapefile'
import { computeGeodesicHectares } from '../../Support/geospatial/parcel-import'
import { holdingId } from '../../Support/farmer-ownership'
import type { HoldingReach } from '../../Support/holding-request'
import { holdingsForAction, reachCovers } from '../../Support/holding-request'
import { resolveApiKeyAccess, userFromNativeRequest } from '../../Support/session'

const PRIVATE_HEADERS = { 'Cache-Control': 'private, no-store', 'Vary': 'Cookie, Authorization' }

/**
 * `GET /api/prescriptions/{fieldId}/isoxml`
 *
 * Exports a safety-clamped, Ed25519-signed ISO 11783-10 (`TASKDATA.XML`) and
 * GeoJSON prescription bundle, or the same zones as a zipped shapefile
 * (`format=shp`), for an owned field (or `demo` for the public
 * Hofgut Lindenbach sample field report).
 */
export default new Action({
  name: 'PrescriptionIsoxmlAction',
  description: 'Download a safety-clamped, Ed25519-signed ISOXML and GeoJSON prescription bundle, or a shapefile',
  method: 'GET',

  async handle(request: RequestInstance) {
    const rawParam = String(request.getParam('fieldId') ?? request.get('fieldId') ?? '').trim()
    const format = String(request.get('format') ?? 'json').toLowerCase()

    if (rawParam === 'demo') {
      const strip = (west: number, east: number): [number, number][] => [[west, 48], [east, 48], [east, 48.005], [west, 48.005]]
      const fieldBoundary = strip(12, 12.008)
      const bundle = generateSignedIsoxmlBundle({
        farmId: 1,
        farmName: 'Sample holding',
        fieldId: 1,
        fieldName: 'Nitrogen demonstration parcel',
        fieldBoundary,
        fieldHectares: computeGeodesicHectares(fieldBoundary),
        crop: 'Winter wheat',
        productKind: 'nitrogen_fertiliser',
        productName: 'Variable-rate KAS 27% (Sample)',
        nitrogenFraction: 0.27,
        seasonNitrogenAppliedKgHa: 45,
        nitrogenRequirementKgHa: 180,
        zones: [strip(12, 12.003), strip(12.003, 12.007), strip(12.007, 12.008)].map((polygon, i) => ({
          zoneId: `sample-${i + 1}`, ratePerHa: [70, 55, 0][i]!, unit: 'kg_n_ha', waterwayDistanceM: [18, 25, 3][i]!,
          areaHa: computeGeodesicHectares(polygon), polygon,
        })),
      })
      if (!bundle.ok)
        return Response.json({ ok: false, safety: bundle.safety }, { status: 422 })
      if (format === 'xml') {
        return new Response(bundle.taskDataXml, {
          status: 200,
          headers: {
            'Content-Type': 'application/xml; charset=utf-8',
            'Content-Disposition': 'attachment; filename="TASKDATA-demo.xml"',
            'X-Prescription-Sha256': bundle.manifest.taskDataSha256,
          },
        })
      }
      return Response.json({ ok: true, sample: true, data: bundle })
    }

    const apiKey = resolveApiKeyAccess(request as unknown as { headers?: Headers | null }, 'prescriptions:read')
    let reach: HoldingReach[]
    let extraHeaders: Record<string, string> = {}
    if (apiKey.matched) {
      if (!apiKey.valid || !apiKey.farmId)
        return Response.json({ ok: false, message: apiKey.reason ?? 'Unauthorized API key.' }, { status: apiKey.status ?? 401, headers: { ...PRIVATE_HEADERS, ...apiKey.quotaHeaders } })
      reach = [{ id: apiKey.farmId, name: '', fieldIds: null, staff: false }]
      extraHeaders = apiKey.quotaHeaders
    }
    else {
      const farmer = await userFromNativeRequest(request as unknown as { headers: Headers })
      if (!farmer?.id)
        return new Response(null, { status: 401, headers: PRIVATE_HEADERS })
      const access = await holdingsForAction(request, farmer, 'prescriptions:read')
      if (!access.ok)
        return Response.json({ ok: false, message: access.message }, { status: access.status, headers: PRIVATE_HEADERS })
      reach = access.reach
    }

    const fieldId = holdingId(rawParam)
    if (!fieldId)
      return Response.json({ ok: false, message: 'A valid field ID is required.' }, { status: 404, headers: PRIVATE_HEADERS })

    const field = await Field.where('id', fieldId).whereIn('farm_id', reach.map(holding => holding.id)).first() as any
    if (!field?.id || !reachCovers(reach, Number(field.farm_id), fieldId))
      return Response.json({ ok: false, message: 'Field not found on your holding.' }, { status: 404, headers: PRIVATE_HEADERS })

    const mapId = holdingId(request.get('map_id'))
    if (!mapId)
      return Response.json({ ok: false, message: 'Select an approved map revision.' }, { status: 422, headers: PRIVATE_HEADERS })
    let approval
    try {
      approval = await approvedPrescription(Number(field.farm_id), fieldId, mapId)
    }
    catch (error) {
      return Response.json({ ok: false, message: error instanceof RangeError ? error.message : 'Map unavailable.' }, { status: error instanceof RangeError ? 422 : 503, headers: PRIVATE_HEADERS })
    }
    const bundle = generateSignedIsoxmlBundle({ ...approval.prescription, revision: approval.revision })

    if (!bundle.ok)
      return Response.json({ ok: false, safety: bundle.safety }, { status: 422, headers: PRIVATE_HEADERS })

    if (format === 'xml') {
      return new Response(bundle.taskDataXml, {
        status: 200,
        headers: {
          ...PRIVATE_HEADERS,
          'Content-Type': 'application/xml; charset=utf-8',
          'Content-Disposition': `attachment; filename="TASKDATA-field-${field.id}.xml"`,
          'X-Prescription-Sha256': bundle.manifest.taskDataSha256,
        },
      })
    }

    // Only what passed the same safety limits as the ISOXML leaves in this format too.
    if (format === 'shp') {
      const { zones, productName } = approval.prescription
      const archive = prescriptionShapefile(`prescription-field-${field.id}-map-${mapId}`, productName, zones.map(zone => ({
        zoneId: zone.zoneId,
        ratePerHa: zone.ratePerHa,
        unit: zone.unit,
        areaHa: zone.areaHa ?? 0,
        ring: zone.polygon!,
      })))
      return new Response(archive, {
        status: 200,
        headers: {
          ...PRIVATE_HEADERS,
          ...extraHeaders,
          'Content-Type': 'application/zip',
          'Content-Disposition': `attachment; filename="prescription-field-${field.id}-map-${mapId}.zip"`,
        },
      })
    }

    return Response.json({ ok: true, data: bundle }, { headers: { ...PRIVATE_HEADERS, ...extraHeaders } })
  },
})
