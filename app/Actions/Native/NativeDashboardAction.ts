import { Action } from '@stacksjs/actions'
import Farm from '../../Models/Farm'
import { managedCapabilities } from '../../Support/capabilities'
import { fieldReport } from '../../Support/catalog'
import { features } from '../../Support/content/features'
import { dashboardFor, detectionsFor, farmIdsFor, fieldsFor, flightsFor } from '../../Support/dashboard'
import { movesFor } from '../../Support/herding/moves'
import { securityOverviewFor } from '../../Support/security/incidents'
import { runSecurityReadinessDrill } from '../../Support/security/resilience'
import { userFromNativeRequest } from '../../Support/session'

const PRIVATE_JSON = { 'Cache-Control': 'private, no-store', 'Vary': 'Authorization, Cookie' }

/**
 * Unified JSON payload for the native macOS and iOS Open Farming apps.
 *
 * When authenticated via Bearer token or session cookie, returns the farmer's
 * real holding, fields, flights, detections, capabilities, and herding log.
 * When unauthenticated, returns the public demonstration field report and
 * full capability catalog (`mode: 'demo'`) so the native app opens directly
 * into real operational telemetry rather than a blank login wall.
 */
export default new Action({
  name: 'NativeDashboardAction',
  description: 'Return farm telemetry, detections, flights, capabilities, and herding moves for native apps',
  method: 'GET',

  async handle(request: RequestInstance) {
    const farmer = await userFromNativeRequest(request as unknown as { headers: Headers })

    if (farmer?.id) {
      const ownedIds = await farmIdsFor(Number(farmer.id))
      const requestedFarmId = Number(request.get('farm_id') ?? request.get('farm') ?? 0)
      const selectedFarmId = ownedIds.includes(requestedFarmId) ? requestedFarmId : (ownedIds[0] ?? 0)

      const ownedFarms = ownedIds.length > 0
        ? await Farm.whereIn('id', ownedIds).orderBy('id', 'asc').get()
        : []

      const [summary, fields, flights, detections, capabilities, rawHerdingMoves, security] = selectedFarmId > 0
        ? await Promise.all([
            dashboardFor(Number(farmer.id), selectedFarmId),
            fieldsFor(selectedFarmId),
            flightsFor(selectedFarmId),
            detectionsFor(selectedFarmId),
            managedCapabilities(selectedFarmId),
            movesFor([selectedFarmId]),
            securityOverviewFor(selectedFarmId),
          ])
        : [await dashboardFor(Number(farmer.id), selectedFarmId), [], [], [], [], [], null]

      const herdingMoves = rawHerdingMoves.map((move: any) => ({
        ...move,
        id: Number(move.id),
        herdName: String(move.herdName ?? move.herd ?? `Move #${move.id}`),
        fromField: String(move.fromField ?? move.from ?? 'Origin'),
        toField: String(move.toField ?? move.to ?? 'Destination'),
        status: String(move.status ?? 'planned'),
        scheduledFor: move.scheduledFor ?? move.plannedAt ?? move.authorisedAt ?? undefined,
        completedAt: move.completedAt ?? undefined,
        welfareScore: move.welfareScore ?? move.stockmanshipScore ?? undefined,
        notes: move.notes ?? move.summary ?? undefined,
      }))

      const lorawanSensors = security ? security.sensors.filter(s => s.transport === 'lorawan') : []
      const upsSensor = security ? security.sensors.find(s => s.kind === 'ups_power') : undefined
      const readinessDrill = security
        ? runSecurityReadinessDrill({
            upsBatteryPercent: upsSensor ? upsSensor.batteryPercent : 0,
            secondarySimHealthy: security.sensors.length > 0 && security.sensors.every(s => s.status !== 'offline'),
            outOfBandLorawanHealthy: lorawanSensors.length > 0 && lorawanSensors.some(s => s.status === 'online'),
            fenceVoltageKv: (() => {
              const raw = security.sensors.find(s => s.kind === 'fence_energiser')?.lastReading
              const parsed = raw ? Number.parseFloat(raw) : Number.NaN
              return Number.isFinite(parsed) ? parsed : null
            })(),
            privacyMaskDigestValid: security.zone.zoneDigestSha256.length === 64,
            soraExpiresAt: security.permit.soraExpiresAt || null,
            gdprSignageVerified: Boolean(security.permit.gdprSignageVerifiedAt),
            tpmAttestationValid: security.sensors.length > 0 && !security.sensors.some(s => s.status === 'tampered'),
            otaSignatureValid: security.sensors.length > 0 && !security.sensors.some(s => s.status === 'tampered'),
          })
        : null

      const activeFarm = ownedFarms.find((f: any) => Number(f.id) === selectedFarmId) as any
      const farm = activeFarm
        ? {
            id: Number(activeFarm.id),
            name: String(activeFarm.name ?? ''),
            region: String(activeFarm.region ?? ''),
            hectares: Number(activeFarm.hectares ?? 0),
            segment: String(activeFarm.segment ?? ''),
          }
        : summary.farm
          ? { id: selectedFarmId, ...summary.farm }
          : null

      return Response.json({
        ok: true,
        authenticated: true,
        mode: 'live',
        fetchedAt: new Date().toISOString(),
        user: {
          id: farmer.id,
          name: farmer.name,
          email: farmer.email,
        },
        farm,
        farms: ownedFarms.map((f: any) => ({
          id: Number(f.id),
          name: String(f.name ?? ''),
          region: String(f.region ?? ''),
          hectares: Number(f.hectares ?? 0),
          segment: String(f.segment ?? ''),
        })),
        totals: summary.totals,
        // Zip fields by index (both `summary.fields` and `fieldsFor` order by `name ASC`) so identically named parcels never collide on ID.
        fields: summary.fields.map((field, index) => ({
          id: fields[index]?.id ?? index + 1,
          ...field,
        })),
        flights,
        detections,
        capabilities,
        herdingMoves,
        security,
        readinessDrill,
        fieldReport: null,
      }, { headers: PRIVATE_JSON })
    }

    // Public demonstration holding backed by the real sample flight record.
    const report = await fieldReport()
    const demoFields = report
      ? [
          {
            id: 1,
            name: report.field,
            crop: report.crop,
            hectares: report.hectares,
            status: 'active',
            lastFlown: report.flownAt,
            detections: report.detections.length,
            treatedHectares: report.treatedHectares,
          },
        ]
      : []

    const demoFlights = report
      ? [
          {
            id: 1,
            field: report.field,
            purpose: 'weed-mapping',
            status: 'complete',
            flownOn: report.flownAt,
            hectares: report.hectares,
            detections: report.detections.length,
          },
        ]
      : []

    const demoDetections = report
      ? report.detections.map((item, idx) => ({
          id: idx + 1,
          kind: String(item.kind ?? 'weed'),
          label: String(item.label ?? 'Detection'),
          severity: String(item.severity ?? 'medium'),
          status: 'open',
          field: report.field,
          foundOn: report.flownAt,
          confidence: Number(item.confidence ?? 0.92),
          hectares: Number(((item.area_m2 ?? 0) / 10_000).toFixed(3)),
        }))
      : []

    const demoCapabilities = ['detect', 'act', 'operate'].map(key => ({
      key,
      capabilities: features
        .filter(f => f.category === key)
        .map((f, idx) => ({
          slug: f.slug,
          name: f.name,
          category: key,
          tagline: f.tagline,
          status: idx < 2 ? 'active' : 'off',
          cadenceDays: 14,
          fieldIds: [],
          fieldNames: [],
          notes: '',
          lastFlown: idx < 2 && report ? report.flownAt : '',
          flights: idx < 2 ? 1 : 0,
          id: null,
        })),
    }))

    return Response.json({
      ok: true,
      authenticated: false,
      mode: 'demo',
      fetchedAt: new Date().toISOString(),
      user: null,
      farm: report
        ? {
            id: 0,
            name: `${report.farm} (Sample)`,
            region: report.region,
            hectares: report.hectares,
            segment: 'arable',
          }
        : {
            id: 0,
            name: 'Open Farming Demo',
            region: 'Sample Holding',
            hectares: 42,
            segment: 'arable',
          },
      farms: [],
      totals: {
        fields: demoFields.length,
        hectares: report?.hectares ?? 0,
        detections: demoDetections.length,
        treatedHectares: report?.treatedHectares ?? 0,
      },
      fields: demoFields,
      flights: demoFlights,
      detections: demoDetections,
      capabilities: demoCapabilities,
      herdingMoves: [],
      fieldReport: report,
    }, { headers: PRIVATE_JSON })
  },
})
