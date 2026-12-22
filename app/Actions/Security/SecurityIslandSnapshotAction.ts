import { Action } from '@stacksjs/actions'
import { holdingForAction } from '../../Support/holding-request'
import { securityOverviewFor } from '../../Support/security/incidents'
import { isProductionEnv } from '../../Support/security/key-material'
import { buildIslandModeSnapshot } from '../../Support/security/resilience'
import { userFromNativeRequest } from '../../Support/session'
import { pemFromEnv } from '../../Support/security/pem-env'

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

    const access = await holdingForAction(request, farmer, 'security:write')
    if (!access.ok)
      return Response.json({ ok: false, message: access.message }, { status: access.status, headers: PRIVATE_JSON })
    const { farm } = access

    const isProd = isProductionEnv()
    // Never reuse the compliance audit signing key across protocols (prevents cross-protocol Ed25519 signature confusion).
    const islandSigningKey = pemFromEnv('OPENFARM_ISLAND_SIGNING_PRIVATE_KEY_PEM')
    if (isProd && !islandSigningKey) {
      return Response.json(
        { ok: false, message: 'OPENFARM_ISLAND_SIGNING_PRIVATE_KEY_PEM must be configured in production to sign Island Mode snapshots.' },
        { status: 503, headers: PRIVATE_JSON },
      )
    }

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
    }, islandSigningKey ? { privateKeyPem: islandSigningKey } : {})

    return Response.json({ ok: true, data: snapshot }, { headers: PRIVATE_JSON })
  },
})
