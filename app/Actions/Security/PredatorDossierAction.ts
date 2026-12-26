import { Action } from '@stacksjs/actions'
import { rateLimit } from '@stacksjs/router'
import Farm from '../../Models/Farm'
import SecurityIncident from '../../Models/SecurityIncident'
import { holdingId } from '../../Support/farmer-ownership'
import { auditHoldingAction, holdingsForAction, wholeHoldingIds } from '../../Support/holding-request'
import { visibleIncidentId } from '../../Support/security/duress'
import { storedFenceReading } from '../../Support/security/fence-reading'
import { buildPredatorCompensationDossier } from '../../Support/security/predator-dossier'
import { userFromNativeRequest } from '../../Support/session'
import { requireRecentConfirmation } from '../../Support/step-up'
import { parseStrictFiniteNumber } from '../../Support/validation-guards'

const PRIVATE_JSON = { 'Cache-Control': 'private, no-store', 'Vary': 'Cookie, Authorization' }

/**
 * `GET /api/security/predator-dossier/{incidentId}`
 *
 * Compiles a signed Wolfsriss / predator-loss state compensation dossier
 * linking the incident hash chain, the fence voltage recorded when the incident
 * was raised, and the Legal Hold reference for an owned holding. The species
 * and head counts are the farmer's own, so they have to be sent.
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
    const confirm = requireRecentConfirmation(request, Number(farmer.id), `/dashboard/security${access.requestedFarmId ? `?farm=${access.requestedFarmId}` : ''}`, PRIVATE_JSON)
    if (confirm)
      return confirm
    const incidentId = holdingId(request.getParam('incidentId') ?? request.get('incident_id'))
    if (!incidentId)
      return Response.json({ ok: false, message: 'Incident not found.' }, { status: 404, headers: PRIVATE_JSON })

    const incident = await SecurityIncident.where('id', await visibleIncidentId(incidentId)).whereIn('farm_id', wholeHoldingIds(access.reach)).first() as any
    if (!incident?.id)
      return Response.json({ ok: false, message: 'Incident not found on your holding.' }, { status: 404, headers: PRIVATE_JSON })

    const farmId = Number(incident.farm_id)
    const farm = await Farm.where('id', farmId).first() as any
    if (String(incident.threat_kind) !== 'predator')
      return Response.json({ ok: false, message: 'Only an incident with a predator can be compiled into a predator-loss dossier.' }, { status: 422, headers: PRIVATE_JSON })
    if (incident.purged_at)
      return Response.json({ ok: false, message: 'This incident was purged under the retention policy, so its evidence is gone.' }, { status: 409, headers: PRIVATE_JSON })
    // The fence as it was when the incident was raised, not as it is today.
    const fence = storedFenceReading(incident.response_log)

    const allowedSpecies = new Set(['sheep', 'cattle', 'goats', 'horses', 'alpacas', 'poultry'])
    const herdSpecies = String(request.get('species') ?? '').trim().toLowerCase()
    const headBefore = parseStrictFiniteNumber(request.get('head_before'), { min: 1, max: 100_000 })
    const headAffected = parseStrictFiniteNumber(request.get('head_affected'), { min: 0, max: headBefore ?? 0 })
    if (!allowedSpecies.has(herdSpecies) || headBefore === null || headAffected === null || !Number.isInteger(headBefore) || !Number.isInteger(headAffected)) {
      return Response.json({ ok: false, message: `Provide species (${[...allowedSpecies].join(', ')}), head_before (1 to 100000) and head_affected (0 to head_before) as whole numbers.` }, { status: 422, headers: PRIVATE_JSON })
    }

    const dossier = buildPredatorCompensationDossier({
      farmName: String(farm?.name ?? `Holding #${farmId}`),
      region: String(farm?.region ?? 'Germany'),
      incidentId,
      detectedAt: String(incident.detected_at ?? incident.created_at ?? new Date().toISOString()),
      threatKind: String(incident.threat_kind ?? 'predator'),
      severity: String(incident.severity ?? 'high'),
      zoneLabel: String(incident.zone_label ?? 'Pasture perimeter'),
      fence,
      evidenceChainSha256: String(incident.evidence_sha256 ?? incident.evidence_hash ?? ''),
      legalHoldActive: Boolean(incident.legal_hold),
      legalHoldRef: (incident.legal_hold_case_ref ?? incident.legal_hold_ref) ? String(incident.legal_hold_case_ref ?? incident.legal_hold_ref) : null,
      herdSpecies,
      headBefore,
      headAffected,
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
