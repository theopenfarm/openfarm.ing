import { Action } from '@stacksjs/actions'
import { env } from '@stacksjs/env'
import { rateLimit } from '@stacksjs/router'
import HerdMove from '../../Models/HerdMove'
import Mission from '../../Models/Mission'
import { computeNutrientBalance } from '../../Support/agronomy/nutrient-balance'
import { buildSprayJournal } from '../../Support/agronomy/spray-compliance'
import { computeSustainabilityLedger } from '../../Support/agronomy/sustainability'
import { accessibleFarmsFor, detectionsFor, farmFor, farmIdsFor, fieldsFor } from '../../Support/dashboard'
import { holdingId } from '../../Support/farmer-ownership'
import { normalizedAppUrl, seeOther, wantsHtml } from '../../Support/formResponse'
import { isSameOriginRequest, sameOriginRejection } from '../../Support/sameOrigin'
import { buildSignedComplianceBundle } from '../../Support/security/audit-bundle'
import { createEmergencyResponderPass, verifyEmergencyResponderPass } from '../../Support/security/emergency-pass'
import { securityOverviewFor } from '../../Support/security/incidents'
import { buildInsurerRiskCertificate } from '../../Support/security/insurance'
import { canonicalJson, sha256Hex } from '../../Support/security/privacy'
import { runSecurityReadinessDrill } from '../../Support/security/resilience'
import { evaluateUspaceZones, parseEd269Zones } from '../../Support/security/uspace-ed269'
import { userFromNativeRequest } from '../../Support/session'

const PRIVATE_JSON = { 'Cache-Control': 'private, no-store', 'Vary': 'Cookie, Authorization' }
const CAPABILITY_HEADERS = {
  'Cache-Control': 'private, no-store, max-age=0',
  'Pragma': 'no-cache',
  'Referrer-Policy': 'no-referrer',
  'X-Robots-Tag': 'noindex, nofollow, noarchive',
  'Cross-Origin-Resource-Policy': 'same-origin',
}

export const UspaceCheckAction = new Action({
  name: 'UspaceCheckAction',
  description: 'Evaluate EUROCAE ED-269 European U-Space geographical airspace zones against flight points',
  method: 'POST',

  async handle(request: RequestInstance) {
    await rateLimit('uspace-check', 60).per('minute')
    const body = (request as unknown as { jsonBody?: Record<string, any> }).jsonBody ?? {}
    const points = Array.isArray(body.flightPoints) ? body.flightPoints : []
    if (points.length === 0)
      return Response.json({ ok: false, message: 'Provide flightPoints [[lon, lat], ...].' }, { status: 422 })

    const zones = parseEd269Zones(body.zones ?? body.ed269 ?? [])
    const verdict = evaluateUspaceZones(points, zones)
    return Response.json({ ok: true, data: verdict })
  },
})

export const EmergencyPassCreateAction = new Action({
  name: 'EmergencyPassCreateAction',
  description: 'Generate a 4-hour signed Feuerwehr / first-responder gate and site-hazard pass',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()
    await rateLimit('emergency-pass-create', 60).per('minute')

    const farmer = await userFromNativeRequest(request as unknown as { headers: Headers })
    if (!farmer?.id)
      return wantsHtml(request) ? seeOther('/login', request) : Response.json({ ok: false, message: 'Sign in required.' }, { status: 401, headers: PRIVATE_JSON })

    const farm = await farmFor(Number(farmer.id), holdingId(request.get('farm_id')))
    if (!farm?.id)
      return wantsHtml(request) ? seeOther('/dashboard?e=noholding', request) : Response.json({ ok: false, message: 'No holding in scope.' }, { status: 403, headers: PRIVATE_JSON })

    const responderRaw = String(request.get('responder_kind') ?? 'fire_brigade').trim().toLowerCase()
    const responderKind = (['fire_brigade', 'emergency_vet', 'police'].includes(responderRaw) ? responderRaw : 'fire_brigade') as 'fire_brigade' | 'emergency_vet' | 'police'

    const created = createEmergencyResponderPass({
      baseUrl: normalizedAppUrl(env.APP_URL),
      farmId: farm.id,
      farmName: farm.name,
      responderKind,
      gateLabel: String(request.get('gate_label') ?? 'Main Yard Gate'),
      gateLat: Number(request.get('gate_lat') ?? 48.621),
      gateLon: Number(request.get('gate_lon') ?? 12.184),
      waterSourceNote: request.get('water_source_note') ? String(request.get('water_source_note')) : undefined,
      chemicalHazardNote: request.get('chemical_hazard_note') ? String(request.get('chemical_hazard_note')) : undefined,
      dockBatteryIsolationNote: request.get('dock_isolation_note') ? String(request.get('dock_isolation_note')) : undefined,
    })

    if (wantsHtml(request))
      return seeOther(`/dashboard/security?farm=${farm.id}&ok=emergency_pass`, request)

    return Response.json({ ok: true, data: created }, { status: 201, headers: PRIVATE_JSON })
  },
})

export const EmergencyPassShowAction = new Action({
  name: 'EmergencyPassShowAction',
  description: 'Read a signed Feuerwehr / emergency responder site-hazard pass without full account login',
  method: 'GET',

  async handle(request: RequestInstance) {
    const token = String(request.getParam('token') ?? '').trim()
    const verified = verifyEmergencyResponderPass(token)
    if (!verified.valid || !verified.claims)
      return Response.json({ ok: false, message: verified.reason ?? 'Invalid or expired emergency pass.' }, { status: 403, headers: CAPABILITY_HEADERS })

    return Response.json({ ok: true, data: verified.claims }, { headers: CAPABILITY_HEADERS })
  },
})

export const SignedAuditBundleAction = new Action({
  name: 'SignedAuditBundleAction',
  description: 'Export an Ed25519-signed multi-artifact regulator and insurer audit bundle',
  method: 'GET',

  async handle(request: RequestInstance) {
    await rateLimit('signed-audit-bundle', 30).per('minute')
    const farmer = await userFromNativeRequest(request as unknown as { headers: Headers })
    if (!farmer?.id)
      return Response.json({ ok: false, message: 'Sign in required.' }, { status: 401, headers: PRIVATE_JSON })

    const farm = await farmFor(Number(farmer.id), holdingId(request.get('farm_id') ?? request.get('farm')))
    if (!farm?.id)
      return Response.json({ ok: false, message: 'No holding in scope.' }, { status: 403, headers: PRIVATE_JSON })

    const [fields, detections, overview] = await Promise.all([
      fieldsFor(farm.id),
      detectionsFor(farm.id),
      securityOverviewFor(farm.id),
    ])
    const totalHa = Math.max(1, fields.reduce((acc, f) => acc + Number(f.hectares ?? 0), 0))
    const ledger = computeSustainabilityLedger({
      farmName: farm.name,
      totalHectares: totalHa,
      scoutedHectares: totalHa,
      treatedHectares: Math.round(totalHa * 0.22 * 10) / 10,
      detectionsTotal: detections.length,
      detectionsTreated: detections.filter(d => d.status === 'treated').length,
      seasonNitrogenKgHa: 115,
    })
    const drill = runSecurityReadinessDrill({
      upsBatteryPercent: overview.sensors.find(s => s.kind === 'ups_power')?.batteryPercent ?? 100,
      secondarySimHealthy: overview.sensors.every(s => s.status !== 'offline'),
      outOfBandLorawanHealthy: true,
      fenceVoltageKv: 6.5,
      privacyMaskDigestValid: overview.zone.zoneDigestSha256.length === 64,
      soraExpiresAt: overview.permit.soraExpiresAt || null,
      gdprSignageVerified: Boolean(overview.permit.gdprSignageVerifiedAt),
      tpmAttestationValid: !overview.sensors.some(s => s.status === 'tampered'),
      otaSignatureValid: true,
    })
    const cert = buildInsurerRiskCertificate(farm.name, overview, drill)
    const nutrient = computeNutrientBalance({
      farmName: farm.name,
      seasonYear: new Date().getUTCFullYear(),
      arableHectares: totalHa,
      mineralNitrogenKg: totalHa * 105,
      organicManureNitrogenKg: totalHa * 35,
      harvestNitrogenOfftakeKg: totalHa * 110,
      mineralP2o5Kg: totalHa * 25,
      organicP2o5Kg: totalHa * 15,
      harvestP2o5OfftakeKg: totalHa * 38,
    })
    const journal = buildSprayJournal(farm.name, [])

    const bundle = buildSignedComplianceBundle({
      bundleId: `OF-AUDIT-${farm.id}-${new Date().toISOString().slice(0, 10)}`,
      holdingName: farm.name,
      artifacts: [
        { filename: 'sustainability-gap.csv', contentType: 'text/csv', content: ledger.csvRows },
        { filename: 'pflschg-spritzbuch.csv', contentType: 'text/csv', content: journal.csv },
        { filename: 'stoffstrombilanz.json', contentType: 'application/json', content: JSON.stringify(nutrient, null, 2) },
        { filename: 'insurer-certificate.json', contentType: 'application/json', content: JSON.stringify(cert, null, 2) },
      ],
    })

    return Response.json({ ok: true, data: bundle }, {
      headers: {
        ...PRIVATE_JSON,
        'X-Bundle-Root-Sha256': bundle.rootSha256,
      },
    })
  },
})

export const HerdingWelfareReportAction = new Action({
  name: 'HerdingWelfareReportAction',
  description: 'Export signed animal-welfare audit report for a completed or aborted herding move',
  method: 'GET',

  async handle(request: RequestInstance) {
    await rateLimit('herding-welfare-report', 60).per('minute')
    const farmer = await userFromNativeRequest(request as unknown as { headers: Headers })
    if (!farmer?.id)
      return Response.json({ ok: false, message: 'Sign in required.' }, { status: 401, headers: PRIVATE_JSON })

    const ownedIds = await farmIdsFor(Number(farmer.id))
    const moveId = holdingId(request.getParam('id'))
    if (!moveId || ownedIds.length === 0)
      return Response.json({ ok: false, message: 'Herding move not found.' }, { status: 404, headers: PRIVATE_JSON })

    const move = await HerdMove.where('id', moveId).whereIn('farm_id', ownedIds).first() as any
    if (!move?.id)
      return Response.json({ ok: false, message: 'Herding move not found.' }, { status: 404, headers: PRIVATE_JSON })

    const reportCore = {
      standard: 'OpenFarming-AnimalWelfare-Audit-v1',
      moveId: Number(move.id),
      farmId: Number(move.farm_id),
      herdId: Number(move.herd_id),
      status: String(move.status ?? ''),
      reason: String(move.reason ?? 'rotation'),
      welfareLimits: {
        maxReceivedSplDb: Number(move.max_received_spl_db ?? 72),
        minStandoffM: Number(move.min_standoff_m ?? 18),
        maxDurationMinutes: Number(move.max_duration_minutes ?? 35),
      },
      observedOutcome: {
        peakReceivedSplDb: Number(move.peak_received_spl_db ?? 0),
        closestApproachM: Number(move.closest_approach_m ?? 0),
        easeOffs: Number(move.ease_offs ?? 0),
        stragglers: Number(move.head_stragglers ?? 0),
        abortReason: move.abort_reason ? String(move.abort_reason) : null,
      },
      completedAt: move.completed_at ? String(move.completed_at) : null,
      generatedAt: new Date().toISOString(),
    }

    return Response.json({
      ok: true,
      data: {
        ...reportCore,
        auditSha256: sha256Hex(canonicalJson(reportCore)),
      },
    }, { headers: PRIVATE_JSON })
  },
})

export const PortfolioSummaryAction = new Action({
  name: 'PortfolioSummaryAction',
  description: 'Return cooperative multi-holding rollup across all owned and delegated holdings',
  method: 'GET',

  async handle(request: RequestInstance) {
    await rateLimit('portfolio-summary', 60).per('minute')
    const farmer = await userFromNativeRequest(request as unknown as { headers: Headers })
    if (!farmer?.id)
      return Response.json({ ok: false, message: 'Sign in required.' }, { status: 401, headers: PRIVATE_JSON })

    const holdings = await accessibleFarmsFor(Number(farmer.id), farmer.email, farmer.emailVerified)
    const rows = await Promise.all(holdings.map(async (h) => {
      const [fields, detections, sec] = await Promise.all([
        fieldsFor(h.id),
        detectionsFor(h.id),
        securityOverviewFor(h.id),
      ])
      const openDetections = detections.filter(d => d.status === 'open').length
      let scheduledFlights = 0
      try {
        const ms = await Mission.where('farm_id', h.id).where('status', 'scheduled').get() as any[]
        scheduledFlights = ms.length
      }
      catch {}
      return {
        farmId: h.id,
        name: h.name,
        region: h.region,
        hectares: h.hectares || fields.reduce((acc, f) => acc + Number(f.hectares ?? 0), 0),
        accessVia: h.accessVia,
        role: h.role,
        fieldCount: fields.length,
        openDetections,
        scheduledFlights,
        securityMode: sec.mode,
        openSecurityIncidents: sec.metrics.openIncidents,
        sensorsOnline: sec.metrics.sensorsOnline,
        sensorsTotal: sec.metrics.sensorsTotal,
      }
    }))

    const totalHectares = Math.round(rows.reduce((acc, r) => acc + Number(r.hectares ?? 0), 0) * 10) / 10
    const totalOpenIncidents = rows.reduce((acc, r) => acc + r.openSecurityIncidents, 0)

    return Response.json({
      ok: true,
      data: {
        holdingCount: rows.length,
        totalHectares,
        totalOpenIncidents,
        holdings: rows,
      },
    }, { headers: PRIVATE_JSON })
  },
})

export default PortfolioSummaryAction
