import { Action } from '@stacksjs/actions'
import Farm from '../../Models/Farm'
import Field from '../../Models/Field'
import { generateSignedIsoxmlBundle } from '../../Support/agronomy/isoxml'
import { fieldReport } from '../../Support/catalog'
import { farmIdsFor } from '../../Support/dashboard'
import { holdingId } from '../../Support/farmer-ownership'
import { resolveApiKeyAccess, userFromNativeRequest } from '../../Support/session'

const PRIVATE_HEADERS = { 'Cache-Control': 'private, no-store', 'Vary': 'Cookie, Authorization' }

/**
 * `GET /api/prescriptions/{fieldId}/isoxml`
 *
 * Exports a safety-clamped, Ed25519-signed ISO 11783-10 (`TASKDATA.XML`) and
 * GeoJSON prescription bundle for an owned field (or `demo` for the public
 * Hofgut Lindenbach sample field report).
 */
export default new Action({
  name: 'PrescriptionIsoxmlAction',
  description: 'Download a safety-clamped, Ed25519-signed ISOXML and GeoJSON prescription bundle',
  method: 'GET',

  async handle(request: RequestInstance) {
    const rawParam = String(request.getParam('fieldId') ?? request.get('fieldId') ?? '').trim()
    const format = String(request.get('format') ?? 'json').toLowerCase()

    if (rawParam === 'demo') {
      const report = await fieldReport()
      const bundle = generateSignedIsoxmlBundle({
        farmId: 0,
        farmName: report?.farm ?? 'Hofgut Lindenbach (Sample)',
        fieldId: 1,
        fieldName: report?.field ?? 'Nordfeld 4',
        crop: report?.crop ?? 'Winter wheat',
        productKind: 'nitrogen_fertiliser',
        productName: 'Variable-rate KAS 27% (Sample)',
        seasonNitrogenAppliedKgHa: 45,
        zones: [
          { zoneId: 'zone-north-high', ratePerHa: 70, unit: 'kg_n_ha', waterwayDistanceM: 18, areaHa: 12.4 },
          { zoneId: 'zone-center-std', ratePerHa: 55, unit: 'kg_n_ha', waterwayDistanceM: 25, areaHa: 18.2 },
          { zoneId: 'zone-buffer-zero', ratePerHa: 0, unit: 'kg_n_ha', waterwayDistanceM: 3, areaHa: 1.8 },
        ],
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
    let ownedIds: number[] = []
    let extraHeaders: Record<string, string> = {}
    if (apiKey.matched) {
      if (!apiKey.valid || !apiKey.farmId)
        return Response.json({ ok: false, message: apiKey.reason ?? 'Unauthorized API key.' }, { status: apiKey.status ?? 401, headers: { ...PRIVATE_HEADERS, ...apiKey.quotaHeaders } })
      ownedIds = [apiKey.farmId]
      extraHeaders = apiKey.quotaHeaders
    }
    else {
      const farmer = await userFromNativeRequest(request as unknown as { headers: Headers })
      if (!farmer?.id)
        return new Response(null, { status: 401, headers: PRIVATE_HEADERS })
      ownedIds = await farmIdsFor(Number(farmer.id))
    }

    const fieldId = holdingId(rawParam)
    if (!fieldId || ownedIds.length === 0)
      return Response.json({ ok: false, message: 'Valid owned field ID is required.' }, { status: 404, headers: PRIVATE_HEADERS })

    const field = await Field.where('id', fieldId).whereIn('farm_id', ownedIds).first() as any
    if (!field?.id)
      return Response.json({ ok: false, message: 'Field not found on your holding.' }, { status: 404, headers: PRIVATE_HEADERS })

    const farm = await Farm.where('id', Number(field.farm_id)).first() as any
    const bundle = generateSignedIsoxmlBundle({
      farmId: Number(field.farm_id),
      farmName: String(farm?.name ?? 'Open Farming Holding'),
      fieldId: Number(field.id),
      fieldName: String(field.name ?? `Field ${field.id}`),
      crop: String(field.crop ?? 'Arable'),
      productKind: 'nitrogen_fertiliser',
      productName: 'Targeted Variable-Rate Prescription',
      seasonNitrogenAppliedKgHa: 40,
      zones: [
        { zoneId: `f${field.id}-core`, ratePerHa: 65, unit: 'kg_n_ha', waterwayDistanceM: 15, areaHa: Math.round(Number(field.hectares ?? 10) * 0.7 * 10) / 10 },
        { zoneId: `f${field.id}-buffer`, ratePerHa: 0, unit: 'kg_n_ha', waterwayDistanceM: 3, areaHa: Math.round(Number(field.hectares ?? 10) * 0.3 * 10) / 10 },
      ],
    })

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

    return Response.json({ ok: true, data: bundle }, { headers: { ...PRIVATE_HEADERS, ...extraHeaders } })
  },
})
