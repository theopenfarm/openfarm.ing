import { Action } from '@stacksjs/actions'
import { rateLimit } from '@stacksjs/router'
import Farm from '../../Models/Farm'
import SecurityIncident from '../../Models/SecurityIncident'
import { holdingId } from '../../Support/farmer-ownership'
import { auditHoldingAction, holdingsForAction, wholeHoldingIds } from '../../Support/holding-request'
import { visibleIncidentId } from '../../Support/security/duress'
import { securityOverviewFor } from '../../Support/security/incidents'
import { buildPredatorCompensationDossier } from '../../Support/security/predator-dossier'
import { userFromNativeRequest } from '../../Support/session'

const PRIVATE_JSON = { 'Cache-Control': 'private, no-store', 'Vary': 'Cookie, Authorization' }

/**
 * `GET /api/security/predator-dossier/{incidentId}`
 *
 * Compiles a signed Wolfsriss / predator-loss state compensation dossier
 * linking the incident hash chain, fence voltage >= 4.0 kV proof, and
 * Legal Hold reference for an owned holding.
 */
export default new Action({
  name: 'PredatorDossierAction',
  description: 'Compile a signed Wolfsriss / predator-loss state compensation dossier',
  method: 'GET',

  async handle(request: RequestInstance) {
    await rateLimit('predator-dossier', 30).per('minute')
    const farmer = await userFromNativeRequest(request as unknown as { headers: Headers })
    if (!farmer?.id)
      return Response.json({ ok: false, message: 'Sign in required.' }, { status: 401, headers: PRIVATE_JSON })

    const access = await holdingsForAction(request, farmer, 'security:write')
    if (!access.ok)
      return Response.json({ ok: false, message: access.message }, { status: access.status, headers: PRIVATE_JSON })
    const incidentId = holdingId(request.getParam('incidentId') ?? request.get('incident_id'))
    if (!incidentId)
      return Response.json({ ok: false, message: 'Incident not found.' }, { status: 404, headers: PRIVATE_JSON })

    const incident = await SecurityIncident.where('id', await visibleIncidentId(incidentId)).whereIn('farm_id', wholeHoldingIds(access.reach)).first() as any
    if (!incident?.id)
      return Response.json({ ok: false, message: 'Incident not found on your holding.' }, { status: 404, headers: PRIVATE_JSON })

    const farmId = Number(incident.farm_id)
    const farm = await Farm.where('id', farmId).first() as any
    const overview = await securityOverviewFor(farmId)

    const fenceSensor = overview.sensors.find(s => s.kind === 'fence_energiser')
    const fenceKv = fenceSensor?.lastReading ? Number.parseFloat(fenceSensor.lastReading) : null
    const validKv = fenceKv !== null && Number.isFinite(fenceKv) ? fenceKv : null

    const allowedSpecies = new Set(['sheep', 'cattle', 'goats', 'horses', 'alpacas', 'poultry'])
    const rawSpecies = String(request.get('species') ?? 'sheep').trim().toLowerCase()
    const herdSpecies = allowedSpecies.has(rawSpecies) ? rawSpecies : 'sheep'
    const rawHeadBefore = Number(request.get('head_before') ?? 45)
    const rawHeadAffected = Number(request.get('head_affected') ?? 0)
    if (!Number.isFinite(rawHeadBefore) || rawHeadBefore < 0 || rawHeadBefore > 100_000
      || !Number.isFinite(rawHeadAffected) || rawHeadAffected < 0 || rawHeadAffected > rawHeadBefore) {
      return Response.json({ ok: false, message: 'Provide finite head_before (0..100000) and head_affected (0..head_before).' }, { status: 422, headers: PRIVATE_JSON })
    }

    const dossier = buildPredatorCompensationDossier({
      farmName: String(farm?.name ?? `Holding #${farmId}`),
      region: String(farm?.region ?? 'Germany'),
      incidentId,
      detectedAt: String(incident.detected_at ?? incident.created_at ?? new Date().toISOString()),
      threatKind: String(incident.threat_kind ?? 'predator'),
      severity: String(incident.severity ?? 'high'),
      zoneLabel: String(incident.zone_label ?? 'Pasture perimeter'),
      fenceBaselineKv: validKv,
      fenceMeetsWolfStandard: validKv !== null && validKv >= 4.0,
      evidenceChainSha256: String(incident.evidence_sha256 ?? incident.evidence_hash ?? ''),
      legalHoldActive: Boolean(incident.legal_hold),
      legalHoldRef: (incident.legal_hold_case_ref ?? incident.legal_hold_ref) ? String(incident.legal_hold_case_ref ?? incident.legal_hold_ref) : null,
      herdSpecies,
      headBefore: Math.round(rawHeadBefore),
      headAffected: Math.round(rawHeadAffected),
      summary: String(incident.summary ?? 'Predator perimeter verification incident.'),
    })

    auditHoldingAction(request, farmer, farmId, {
      action: 'security.dossier_exported',
      target: `incident:${incidentId}`,
    })

    return Response.json({ ok: true, data: dossier }, {
      headers: {
        ...PRIVATE_JSON,
        'X-Dossier-Sha256': dossier.dossierSha256,
      },
    })
  },
})
