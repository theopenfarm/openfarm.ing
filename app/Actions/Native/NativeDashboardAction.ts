import { Action } from '@stacksjs/actions'
import { managedCapabilities } from '../../Support/capabilities'
import { fieldReport } from '../../Support/catalog'
import { features } from '../../Support/content/features'
import { accessibleFarmsFor, dashboardFor, detectionsFor, flightsFor, hasHoldingScopePermission, scopedFieldIds } from '../../Support/dashboard'
import { requestedHolding } from '../../Support/holding-request'
import { movesFor } from '../../Support/herding/moves'
import { nativeDetection } from '../../Support/detection-workflow'
import { securityOverviewFor } from '../../Support/security/incidents'
import { measuredReadiness } from '../../Support/security/measured-readiness'
import { requestSessionToken, userFromNativeRequest } from '../../Support/session'

const PRIVATE_JSON = { 'Cache-Control': 'private, no-store', 'Vary': 'Authorization, Cookie' }

/**
 * Unified JSON payload for the native macOS and iOS Open Farming apps.
 *
 * When authenticated via Bearer token or session cookie, returns the farmer's
 * holding (their own or one shared with them, as far as their role reads), fields, flights, detections, capabilities, and herding log.
 * A request that sends no sign-in at all gets the public demonstration field
 * report and capability catalog (`mode: 'demo'`). A sign-in that has ended is
 * refused: sample data in its place would look like the farmer's own holding.
 */
export default new Action({
  name: 'NativeDashboardAction',
  description: 'Return farm telemetry, detections, flights, capabilities, and herding moves for native apps',
  method: 'GET',

  async handle(request: RequestInstance) {
    const farmer = await userFromNativeRequest(request as unknown as { headers: Headers })

    if (farmer?.id) {
      const requested = requestedHolding(request)
      if (!requested.ok)
        return Response.json({ ok: false, message: requested.message }, { status: requested.status, headers: PRIVATE_JSON })
      const holdings = await accessibleFarmsFor(Number(farmer.id), farmer.email, farmer.emailVerified)
      const selected = requested.id === null ? holdings[0] : holdings.find(holding => holding.id === requested.id)
      if (requested.id !== null && !selected)
        return Response.json({ ok: false, message: 'No holding in scope for this account.' }, { status: 403, headers: PRIVATE_JSON })
      const selectedFarmId = selected?.id ?? 0
      // Each part of the payload is what this person's role may read.
      const mayRead = (scope: string) => Boolean(selected) && hasHoldingScopePermission(selected!, scope)

      const [summary, flights, detections, capabilities, rawHerdingMoves, security] = selectedFarmId > 0
        ? await Promise.all([
            dashboardFor(Number(farmer.id), selectedFarmId, farmer),
            flightsFor(selectedFarmId, undefined, scopedFieldIds(selected, 'flights:read')),
            detectionsFor(selectedFarmId, undefined, scopedFieldIds(selected, 'detections:read')),
            mayRead('fields:read') ? managedCapabilities(selectedFarmId) : [],
            mayRead('herding:read') ? movesFor([selectedFarmId]) : [],
            mayRead('security:read') ? securityOverviewFor(selectedFarmId) : null,
          ])
        : [await dashboardFor(Number(farmer.id), selectedFarmId), [], [], [], [], null]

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

      const readinessDrill = security ? measuredReadiness(security) : null

      const farms = holdings.map(({ id, name, region, hectares, segment, role }) => ({ id, name, region, hectares, segment, role }))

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
        farm: farms.find(item => item.id === selectedFarmId) ?? null,
        farms,
        totals: summary.totals,
        // `summary.fields` carries canonical DB `id` directly ordered by `(name, id)` without index zipping.
        fields: summary.fields,
        flights,
        detections: detections.map(nativeDetection),
        capabilities,
        herdingMoves,
        security,
        readinessDrill,
        fieldReport: null,
      }, { headers: PRIVATE_JSON })
    }

    const native = request as unknown as { headers: Headers }
    if (native.headers?.get?.('authorization') || requestSessionToken(native))
      return Response.json({ ok: false, message: 'Your sign-in has ended. Sign in again.' }, { status: 401, headers: PRIVATE_JSON })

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
            purpose: 'targeted-weed-control',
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
          confidence: Number(item.confidence) > 0 ? Number(item.confidence) : null,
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
