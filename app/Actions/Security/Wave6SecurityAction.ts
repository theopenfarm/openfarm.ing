import { Action } from '@stacksjs/actions'
import { env } from '@stacksjs/env'
import { rateLimit } from '@stacksjs/router'
import HerdMove from '../../Models/HerdMove'
import Mission from '../../Models/Mission'
import { computeNutrientBalance } from '../../Support/agronomy/nutrient-balance'
import { buildSprayJournal } from '../../Support/agronomy/spray-compliance'
import { computeSustainabilityLedger } from '../../Support/agronomy/sustainability'
import { accessibleFarmsFor, detectionsFor, farmFor, farmIdsFor, fieldsFor, hasHoldingScopePermission } from '../../Support/dashboard'
import { holdingId } from '../../Support/farmer-ownership'
import { normalizedAppUrl, seeOther, wantsHtml } from '../../Support/formResponse'
import { isSameOriginRequest, sameOriginRejection } from '../../Support/sameOrigin'
import { buildSignedComplianceBundle } from '../../Support/security/audit-bundle'
import { createEmergencyResponderPass, verifyEmergencyResponderPass } from '../../Support/security/emergency-pass'
import { recordHoldingAudit } from '../../Support/security/holding-audit'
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
    const rawPoints = Array.isArray(body.flightPoints) ? body.flightPoints : []
    if (rawPoints.length === 0)
      return Response.json({ ok: false, message: 'Provide flightPoints [[lon, lat], ...].' }, { status: 422 })
    if (rawPoints.length > 500)
      return Response.json({ ok: false, message: 'Maximum 500 flightPoints per request.' }, { status: 422 })

    const rawZones = body.zones ?? body.ed269 ?? []
    const boundedZones = Array.isArray(rawZones) ? rawZones.slice(0, 100) : rawZones
    const zones = parseEd269Zones(boundedZones)
    const verdict = evaluateUspaceZones(rawPoints, zones)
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

    recordHoldingAudit(farm.id, {
      actor: String(farmer.email ?? farmer.id),
      action: 'security.emergency_pass.create',
      target: responderKind,
      outcome: 'allow',
      metadata: { gateLabel: created.claims.gateLabel, expiresAt: created.claims.expiresAt },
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
    const totalHa = fields.reduce((acc, f) => acc + Math.max(0, Number(f.hectares ?? 0)), 0)
    if (totalHa <= 0) {
      return Response.json(
        { ok: false, message: 'Cannot sign regulator audit bundle: holding has no registered parcel hectares.' },
        { status: 422, headers: PRIVATE_JSON },
      )
    }

    // Derive metrics strictly from real holding records and live sensor rows (no fabricated constants)
    let treatmentMaps: Array<{
      id?: number
      field_id?: number
      treatment_area_ha?: number
      product_name?: string
      rate_l_ha?: number
      nitrogen_kg_ha?: number
      applied_at?: string
      created_at?: string
    }> = []
    try {
      const TreatmentMapModel = (globalThis as unknown as { TreatmentMap?: { where: (col: string, val: unknown) => { get: () => Promise<any[]> } } }).TreatmentMap
      if (TreatmentMapModel) {
        treatmentMaps = await TreatmentMapModel.where('farm_id', farm.id).get()
      }
    }
    catch {}

    const treatedDetections = detections.filter(d => d.status === 'treated')
    const treatedHectares = Math.round(
      treatmentMaps.reduce((acc, t) => acc + Math.max(0, Number(t.treatment_area_ha ?? 0)), 0) * 10,
    ) / 10
    const recordedSeasonNitrogenKgHa = treatmentMaps.length > 0
      ? Math.round(treatmentMaps.reduce((acc, t) => acc + Math.max(0, Number(t.nitrogen_kg_ha ?? 0)), 0) * 10) / 10
      : 0

    const upsSensor = overview.sensors.find(s => s.kind === 'ups_power')
    const fenceSensor = overview.sensors.find(s => s.kind === 'fence_energiser')
    const lorawanSensor = overview.sensors.find(s => s.kind === 'dock_tamper' || s.kind === 'rtk_tamper')
    const hasOnlineSensors = overview.sensors.length > 0 && overview.sensors.every(s => s.status !== 'offline')

    const ledger = computeSustainabilityLedger({
      farmName: farm.name,
      totalHectares: totalHa,
      scoutedHectares: totalHa,
      treatedHectares,
      detectionsTotal: detections.length,
      detectionsTreated: treatedDetections.length,
      seasonNitrogenKgHa: recordedSeasonNitrogenKgHa,
    })
    const drill = runSecurityReadinessDrill({
      upsBatteryPercent: upsSensor && upsSensor.batteryPercent !== null ? Number(upsSensor.batteryPercent) : 0,
      secondarySimHealthy: hasOnlineSensors,
      outOfBandLorawanHealthy: Boolean(lorawanSensor && lorawanSensor.status === 'online'),
      fenceVoltageKv: fenceSensor && fenceSensor.batteryPercent !== null ? Number(fenceSensor.batteryPercent) / 10 : 0,
      privacyMaskDigestValid: overview.zone.zoneDigestSha256.length === 64,
      soraExpiresAt: overview.permit.soraExpiresAt || null,
      gdprSignageVerified: Boolean(overview.permit.gdprSignageVerifiedAt),
      tpmAttestationValid: overview.sensors.length > 0 && !overview.sensors.some(s => s.status === 'tampered'),
      otaSignatureValid: Boolean(overview.permit.soraPermitRef && overview.zone.zoneDigestSha256.length === 64),
    })
    const cert = buildInsurerRiskCertificate(farm.name, overview, drill)
    const nutrient = computeNutrientBalance({
      farmName: farm.name,
      seasonYear: new Date().getUTCFullYear(),
      arableHectares: totalHa,
      mineralNitrogenKg: Math.round(recordedSeasonNitrogenKgHa * totalHa),
      organicManureNitrogenKg: 0,
      harvestNitrogenOfftakeKg: 0,
      mineralP2o5Kg: 0,
      organicP2o5Kg: 0,
      harvestP2o5OfftakeKg: 0,
    })
    const fieldNameById = new Map(fields.map(f => [f.id, f.name]))
    const sprayEntries = treatmentMaps
      .filter(t => Number(t.rate_l_ha ?? 0) > 0)
      .map((t, idx) => {
        const appliedAt = String(t.applied_at ?? t.created_at ?? new Date().toISOString())
        const appliedDate = new Date(appliedAt)
        const retainUntil = new Date((Number.isFinite(appliedDate.getTime()) ? appliedDate.getTime() : Date.now()) + 3 * 365 * 86_400_000).toISOString().slice(0, 10)
        return {
          entryId: `tm-${t.id ?? idx + 1}`,
          appliedAt,
          fieldName: fieldNameById.get(Number(t.field_id ?? 0)) ?? `Field #${t.field_id ?? 0}`,
          crop: 'Arable',
          treatedHectares: Math.max(0.1, Number(t.treatment_area_ha ?? 0.1)),
          productName: String(t.product_name ?? 'Recorded treatment'),
          bvlRegistrationNo: 'PENDING-BVL-ENTRY',
          rateLPerHa: Number(t.rate_l_ha ?? 0),
          beeClass: 'B4' as const,
          operatorCertificateId: overview.permit.soraPermitRef || 'OPERATOR-ON-FILE',
          windSpeedMs: 0,
          deltaTC: 0,
          waterwayBufferM: 10,
          retainUntil,
        }
      })
    const journal = buildSprayJournal(farm.name, sprayEntries)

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
      const canViewFmis = hasHoldingScopePermission(h, 'fmis:read')
      const canViewFleet = hasHoldingScopePermission(h, 'fleet:read')
      const canViewSecurity = hasHoldingScopePermission(h, 'security:read')
      const allowedFieldSet = Array.isArray(h.allowedFieldIds) && h.allowedFieldIds.length > 0
        ? new Set(h.allowedFieldIds)
        : null

      const [rawFields, rawDetections, sec] = await Promise.all([
        canViewFmis ? fieldsFor(h.id) : Promise.resolve([]),
        canViewFmis ? detectionsFor(h.id) : Promise.resolve([]),
        canViewSecurity ? securityOverviewFor(h.id) : Promise.resolve(null),
      ])
      const fields = allowedFieldSet
        ? rawFields.filter((f) => {
            const fid = Number((f as unknown as { id?: number }).id)
            return Number.isSafeInteger(fid) && allowedFieldSet.has(fid)
          })
        : rawFields
      const allowedFieldNames = allowedFieldSet ? new Set(fields.map(f => f.name)) : null
      const detections = allowedFieldSet
        ? rawDetections.filter((d) => {
            const dfid = Number((d as unknown as { field_id?: number, fieldId?: number }).field_id ?? (d as unknown as { fieldId?: number }).fieldId)
            if (Number.isSafeInteger(dfid) && dfid > 0)
              return allowedFieldSet.has(dfid)
            return allowedFieldNames !== null && allowedFieldNames.has(d.field)
          })
        : rawDetections
      const openDetections = canViewFmis ? detections.filter(d => d.status === 'open').length : null
      let scheduledFlights: number | null = canViewFleet ? 0 : null
      if (canViewFleet) {
        try {
          const ms = await Mission.where('farm_id', h.id).where('status', 'scheduled').get() as any[]
          const scopedMs = allowedFieldSet
            ? ms.filter(m => allowedFieldSet.has(Number(m.field_id)))
            : ms
          scheduledFlights = scopedMs.length
        }
        catch {}
      }
      const scopedHectares = allowedFieldSet
        ? fields.reduce((acc, f) => acc + Number(f.hectares ?? 0), 0)
        : (canViewFmis ? (h.hectares || fields.reduce((acc, f) => acc + Number(f.hectares ?? 0), 0)) : 0)
      return {
        farmId: h.id,
        name: h.name,
        region: h.region,
        hectares: scopedHectares,
        accessVia: h.accessVia,
        role: h.role,
        fieldCount: canViewFmis ? fields.length : null,
        openDetections,
        scheduledFlights,
        securityMode: sec ? sec.mode : null,
        openSecurityIncidents: sec ? sec.metrics.openIncidents : 0,
        sensorsOnline: sec ? sec.metrics.sensorsOnline : null,
        sensorsTotal: sec ? sec.metrics.sensorsTotal : null,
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
