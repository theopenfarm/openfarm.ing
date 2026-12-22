import { Action } from '@stacksjs/actions'
import { env } from '@stacksjs/env'
import { rateLimit } from '@stacksjs/router'
import HerdMove from '../../Models/HerdMove'
import { holdingReport } from '../../Support/agronomy/holding-report'
import { AssessmentRefusal, defineAssessment, maybe, need } from '../../Support/assessment'
import { accessibleFarmsFor, allowedFieldIdsForScope, detectionTotals, farmFor, farmIdsFor, farmWithScope, fieldScope, fieldsFor, flightTotals, hasHoldingScopePermission } from '../../Support/dashboard'
import { holdingId } from '../../Support/farmer-ownership'
import { normalizedAppUrl, seeOther, wantsHtml } from '../../Support/formResponse'
import { isSameOriginRequest, sameOriginRejection } from '../../Support/sameOrigin'
import { buildSignedComplianceBundle } from '../../Support/security/audit-bundle'
import type { EmergencyResponderKind } from '../../Support/security/emergency-pass'
import { createEmergencyResponderPass, EMERGENCY_RESPONDER_KINDS, revokeEmergencyResponderPass, verifyEmergencyResponderPass } from '../../Support/security/emergency-pass'
import { recordHoldingAudit } from '../../Support/security/holding-audit'
import { securityOverviewFor, securitySummaryFor } from '../../Support/security/incidents'
import { measuredCertificate } from '../../Support/security/measured-readiness'
import { canonicalJson, sha256Hex } from '../../Support/security/privacy'
import { evaluateUspaceZones, MAX_ED269_ZONES, parseEd269Zones } from '../../Support/security/uspace-ed269'
import { userFromNativeRequest } from '../../Support/session'

const PRIVATE_JSON = { 'Cache-Control': 'private, no-store', 'Vary': 'Cookie, Authorization' }
const CAPABILITY_HEADERS = {
  'Cache-Control': 'private, no-store, max-age=0',
  'Pragma': 'no-cache',
  'Referrer-Policy': 'no-referrer',
  'X-Robots-Tag': 'noindex, nofollow, noarchive',
  'Cross-Origin-Resource-Policy': 'same-origin',
}

export const UspaceCheckAction = defineAssessment({
  name: 'UspaceCheckAction',
  description: 'Evaluate EUROCAE ED-269 European U-Space geographical airspace zones against flight points',
  path: '/api/security/uspace-check',
  limit: 'uspace-check',
  fields: {
    flightPoints: need.array(need.array(need.number({ min: -180, max: 180 }), { minItems: 2, maxItems: 3 }), { minItems: 1, maxItems: 500 }),
    zones: maybe.json(`An ED-269 document or a list of its zones, 1 to ${MAX_ED269_ZONES}. Required, here or as ed269.`),
    ed269: maybe.json('The same as zones.'),
  },
  evaluate: (input) => {
    const zones = input.zones ?? input.ed269
    if (zones === undefined)
      throw new AssessmentRefusal('Required: zones. Airspace is only clear of the zones it was checked against.', ['zones'])
    return evaluateUspaceZones(input.flightPoints.map(([lon, lat]) => [lon!, lat!]), parseEd269Zones(zones))
  },
})

function trimmed(value: unknown, max: number): string {
  return String(value ?? '').trim().slice(0, max)
}

/** A coordinate the farmer typed, or NaN when the field was left empty. */
function coordinate(value: unknown): number {
  const text = String(value ?? '').trim().replace(',', '.')
  return text === '' ? Number.NaN : Number(text)
}

export const EmergencyPassCreateAction = new Action({
  name: 'EmergencyPassCreateAction',
  description: 'Issue a first-responder pass showing the gate and the site notes the farmer recorded',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()
    await rateLimit('emergency-pass-create', 30).per('hour')

    const farmer = await userFromNativeRequest(request as unknown as { headers: Headers })
    if (!farmer?.id)
      return wantsHtml(request) ? seeOther('/login', request) : Response.json({ ok: false, message: 'Sign in required.' }, { status: 401, headers: PRIVATE_JSON })

    const farm = await farmWithScope(farmer, holdingId(request.get('farm_id')), 'security:write')
    if (!farm?.id)
      return wantsHtml(request) ? seeOther('/dashboard?e=noholding', request) : Response.json({ ok: false, message: 'No holding in scope.' }, { status: 403, headers: PRIVATE_JSON })

    const responderRaw = trimmed(request.get('responder_kind'), 32).toLowerCase()
    const responderKind = (EMERGENCY_RESPONDER_KINDS as readonly string[]).includes(responderRaw) ? responderRaw as EmergencyResponderKind : null
    const hoursRaw = Number(request.get('valid_hours') ?? 4)
    let created: ReturnType<typeof createEmergencyResponderPass>
    try {
      if (!responderKind)
        throw new RangeError('Choose who the pass is for.')
      created = createEmergencyResponderPass(normalizedAppUrl(env.APP_URL), {
        farmId: farm.id,
        farmName: farm.name,
        responderKind,
        gateLabel: trimmed(request.get('gate_label'), 120),
        gateLat: coordinate(request.get('gate_lat')),
        gateLon: coordinate(request.get('gate_lon')),
        contactName: trimmed(request.get('contact_name'), 80),
        contactPhone: trimmed(request.get('contact_phone'), 40),
        waterSourceNote: trimmed(request.get('water_source_note'), 280),
        chemicalHazardNote: trimmed(request.get('chemical_hazard_note'), 280),
        dockBatteryIsolationNote: trimmed(request.get('dock_isolation_note'), 280),
        ttlSeconds: Number.isFinite(hoursRaw) ? hoursRaw * 3600 : undefined,
      })
    }
    catch (error) {
      return wantsHtml(request)
        ? seeOther(`/dashboard/security?farm=${farm.id}&e=emergency_pass#emergency-pass`, request)
        : Response.json({ ok: false, message: error instanceof Error ? error.message : 'Could not issue the pass.' }, { status: 422, headers: PRIVATE_JSON })
    }

    recordHoldingAudit(farm.id, {
      actor: String(farmer.email ?? farmer.id),
      action: 'security.emergency_pass.create',
      target: `${responderKind}:${created.pass.id}`,
      outcome: 'allow',
      metadata: { gateLabel: created.pass.payload.gateLabel, expiresAt: created.pass.expiresAt },
    })

    // The farmer lands on the pass itself, whose address is the link to hand over.
    if (wantsHtml(request))
      return seeOther(`/emergency/${created.token}`, request)

    return Response.json({ ok: true, data: { url: created.url, token: created.token, id: created.pass.id, expiresAt: created.pass.expiresAt, details: created.pass.payload } }, { status: 201, headers: PRIVATE_JSON })
  },
})

export const EmergencyPassRevokeAction = new Action({
  name: 'EmergencyPassRevokeAction',
  description: 'End a first-responder pass before it expires',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()
    await rateLimit('emergency-pass-revoke', 60).per('hour')

    const farmer = await userFromNativeRequest(request as unknown as { headers: Headers })
    if (!farmer?.id)
      return wantsHtml(request) ? seeOther('/login', request) : Response.json({ ok: false, message: 'Sign in required.' }, { status: 401, headers: PRIVATE_JSON })

    const farm = await farmWithScope(farmer, holdingId(request.get('farm_id')), 'security:write')
    if (!farm?.id)
      return wantsHtml(request) ? seeOther('/dashboard?e=noholding', request) : Response.json({ ok: false, message: 'No holding in scope.' }, { status: 403, headers: PRIVATE_JSON })

    const passId = String(request.getParam('passId') ?? '').trim()
    const revoked = revokeEmergencyResponderPass(farm.id, passId)
    if (revoked) {
      recordHoldingAudit(farm.id, {
        actor: String(farmer.email ?? farmer.id),
        action: 'security.emergency_pass.revoke',
        target: passId,
        outcome: 'allow',
      })
    }
    if (wantsHtml(request))
      return seeOther(`/dashboard/security?farm=${farm.id}&${revoked ? 'ok' : 'e'}=emergency_pass_revoked#emergency-pass`, request)
    return Response.json({ ok: revoked }, { status: revoked ? 200 : 404, headers: PRIVATE_JSON })
  },
})

export const EmergencyPassShowAction = new Action({
  name: 'EmergencyPassShowAction',
  description: 'Read a first-responder pass without an account',
  method: 'GET',

  async handle(request: RequestInstance) {
    const verified = verifyEmergencyResponderPass(String(request.getParam('token') ?? ''))
    if (!verified.valid)
      return Response.json({ ok: false, message: verified.reason === 'expired' ? 'This pass has expired or was ended.' : 'Invalid pass.' }, { status: 403, headers: CAPABILITY_HEADERS })

    return Response.json({ ok: true, data: { ...verified.pass.payload, expiresAt: verified.pass.expiresAt } }, { headers: CAPABILITY_HEADERS })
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

    const now = new Date()
    const report = await holdingReport(farm.id, farm.name, now).catch(() => null)
    if (!report?.journal)
      return Response.json({ ok: false, message: 'Application or survey evidence unavailable. Nothing signed.' }, { status: 503, headers: PRIVATE_JSON })
    const { ledger, nutrient, journal, activity } = report
    if (!(ledger.totalHectares > 0))
      return Response.json({ ok: false, message: 'Register parcel hectares before signing.' }, { status: 422, headers: PRIVATE_JSON })
    const cert = measuredCertificate(farm.name, await securityOverviewFor(farm.id), now)

    const bundle = buildSignedComplianceBundle({
      bundleId: `OF-AUDIT-${farm.id}-${new Date().toISOString().slice(0, 10)}`,
      holdingName: farm.name,
      artifacts: [
        { filename: 'activity.json', contentType: 'application/json', content: JSON.stringify(activity) },
        { filename: 'sustainability-gap.csv', contentType: 'text/csv', content: ledger.csvRows },
        { filename: 'pflschg-spritzbuch.csv', contentType: 'text/csv', content: journal.csv },
        { filename: 'nutrient-applications.json', contentType: 'application/json', content: JSON.stringify(nutrient, null, 2) },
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

    if (!['complete', 'aborted'].includes(move.status) || !move.started_at || !move.completed_at)
      return Response.json({ ok: false, message: 'A finished drive is required.' }, { status: 409, headers: PRIVATE_JSON })

    const reportCore = {
      standard: 'OpenFarming-AnimalWelfare-Audit-v1',
      moveId: Number(move.id),
      farmId: Number(move.farm_id),
      herdId: Number(move.herd_id),
      status: String(move.status ?? ''),
      reason: String(move.reason ?? 'rotation'),
      welfareLimits: {
        maxReceivedSplDb: move.max_received_spl_db ?? null,
        minStandoffM: move.min_standoff_m ?? null,
        maxDurationMinutes: move.max_drive_minutes ?? null,
      },
      observedOutcome: {
        peakReceivedSplDb: move.peak_received_spl_db ?? null,
        closestApproachM: move.closest_approach_m ?? null,
        easeOffs: move.ease_offs ?? null,
        stragglers: move.head_stragglers ?? null,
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
      // Each figure is scoped by the permission it needs: an empty list means
      // no field at all, and null the whole holding.
      const fieldIds = fieldScope(allowedFieldIdsForScope(h, 'fields:read'))
      const detectionIds = fieldScope(allowedFieldIdsForScope(h, 'detections:read'))
      const flightIds = fieldScope(allowedFieldIdsForScope(h, 'flights:read'))
      const [fields, detectionCounts, flightCounts, sec] = await Promise.all([
        canViewFmis ? fieldsFor(h.id, fieldIds) : Promise.resolve([]),
        canViewFmis ? detectionTotals(h.id, detectionIds) : Promise.resolve(null),
        canViewFleet ? flightTotals(h.id, flightIds) : Promise.resolve(null),
        canViewSecurity ? securitySummaryFor(h.id) : Promise.resolve(null),
      ])
      const openDetections = detectionCounts ? detectionCounts.open : null
      const scheduledFlights = flightCounts ? flightCounts.scheduled : null
      const scopedHectares = fieldIds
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
        openSecurityIncidents: sec ? sec.openIncidents : null,
        sensorsOnline: sec ? sec.sensorsOnline : null,
        sensorsTotal: sec ? sec.sensorsTotal : null,
      }
    }))

    const totalHectares = Math.round(rows.reduce((acc, r) => acc + Number(r.hectares ?? 0), 0) * 10) / 10
    // Null when this person may look at no holding's security: that is not "none open".
    const counted = rows.filter(r => r.openSecurityIncidents !== null)
    const totalOpenIncidents = counted.length > 0 ? counted.reduce((acc, r) => acc + Number(r.openSecurityIncidents), 0) : null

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
