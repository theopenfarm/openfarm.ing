import { Action } from '@stacksjs/actions'
import { farmFor } from '../../Support/dashboard'
import { securityOverviewFor } from '../../Support/security/incidents'
import { buildIslandModeSnapshot } from '../../Support/security/resilience'
import { userFromNativeRequest } from '../../Support/session'

const PRIVATE_JSON = { 'Cache-Control': 'private, no-store', 'Vary': 'Cookie, Authorization' }

/**
 * `GET /api/security/island-snapshot`
 *
 * Exports a signed, hash-verified "Island Mode" offline edge snapshot so the
 * local farm edge hub keeps perimeter fusion, delivery-pass allowlists, and
 * privacy masks running when fiber and LTE links are severed.
 */
export default new Action({
  name: 'SecurityIslandSnapshotAction',
  description: 'Export signed offline Island Mode snapshot for the local edge security hub',
  method: 'GET',

  async handle(request: RequestInstance) {
    const farmer = await userFromNativeRequest(request as unknown as { headers: Headers })
    if (!farmer?.id)
      return new Response(null, { status: 401, headers: PRIVATE_JSON })

    const farm = await farmFor(Number(farmer.id))
    if (!farm?.id)
      return Response.json({ ok: false, message: 'No holding found for this account.' }, { status: 403, headers: PRIVATE_JSON })

    const overview = await securityOverviewFor(Number(farm.id))
    const snapshot = buildIslandModeSnapshot({
      farmId: Number(farm.id),
      mode: overview.mode,
      zoneDigestSha256: overview.zone.zoneDigestSha256,
      retentionHours: overview.zone.retentionHours,
      activePresences: overview.presences
        .filter(p => !p.revokedAt)
        .map(p => ({
          label: p.label,
          kind: p.kind,
          identifier: p.identifier,
          gateScope: p.gateScope,
          validUntil: p.validUntil,
        })),
    })

    return Response.json({ ok: true, data: snapshot }, { headers: PRIVATE_JSON })
  },
})
