import { Action } from '@stacksjs/actions'
import { rateLimit } from '@stacksjs/router'
import { holdingId } from '../../Support/farmer-ownership'
import { auditHoldingAction, holdingsForAction, wholeHoldingIds } from '../../Support/holding-request'
import { visibleIncidentId } from '../../Support/security/duress'
import { exportIncidentEvidence } from '../../Support/security/incidents'
import { userFromNativeRequest } from '../../Support/session'
import { requireRecentConfirmation } from '../../Support/step-up'

const SANDBOXED_JSON = {
  'Cache-Control': 'private, no-store',
  'Vary': 'Authorization, Cookie',
  'Content-Security-Policy': 'sandbox',
  'X-Content-Type-Options': 'nosniff',
}

export default new Action({
  name: 'SecurityEvidenceExportAction',
  description: 'Export a tamper-evident signed chain-of-custody evidence manifest for one security incident',
  method: 'GET',

  async handle(request: RequestInstance) {
    await rateLimit('security-evidence-export', 60).per('minute')

    const farmer = await userFromNativeRequest(request as unknown as { headers: Headers })
    if (!farmer?.id)
      return Response.json({ ok: false, message: 'Sign in required.' }, { status: 401, headers: SANDBOXED_JSON })

    const access = await holdingsForAction(request, farmer, 'security:write')
    if (!access.ok)
      return Response.json({ ok: false, message: access.message }, { status: access.status, headers: SANDBOXED_JSON })
    const incidentId = holdingId(request.getParam('id') ?? request.get('incident_id'))
    if (incidentId === null)
      return Response.json({ ok: false, message: 'Invalid incident ID.' }, { status: 422, headers: SANDBOXED_JSON })

    const confirm = requireRecentConfirmation(request, Number(farmer.id), `/dashboard/security${access.requestedFarmId ? `?farm=${access.requestedFarmId}` : ''}`, SANDBOXED_JSON)
    if (confirm)
      return confirm

    const result = await exportIncidentEvidence(wholeHoldingIds(access.reach), await visibleIncidentId(incidentId), Number(farmer.id))
    if (!result.ok)
      return Response.json({ ok: false, message: result.error }, { status: result.status, headers: SANDBOXED_JSON })

    auditHoldingAction(request, farmer, result.farmId, {
      action: 'security.evidence_exported',
      target: `incident:${incidentId}`,
    })

    return new Response(JSON.stringify(result.manifest, null, 2), {
      status: 200,
      headers: {
        ...SANDBOXED_JSON,
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Disposition': `attachment; filename="openfarming-incident-${incidentId}-evidence.json"`,
      },
    })
  },
})
