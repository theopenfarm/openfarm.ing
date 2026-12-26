import { Action } from '@stacksjs/actions'
import { log } from '@stacksjs/logging'
import { rateLimit } from '@stacksjs/router'
import { collectAccountExport } from '../../Support/account-export'
import { buildFarmerGdprExport } from '../../Support/account-gdpr'
import { ownedFarmIds } from '../../Support/farmer-ownership'
import { recordHoldingAudit } from '../../Support/security/holding-audit'
import { userFromNativeRequest } from '../../Support/session'
import { requireRecentConfirmation } from '../../Support/step-up'

const PRIVATE_JSON = { 'Cache-Control': 'private, no-store', 'Vary': 'Cookie, Authorization' }

/**
 * `GET /api/account/gdpr-export`
 *
 * Self-service GDPR Art. 15 (Right of Access) & Art. 20 (Data Portability)
 * JSON archive of everything the account holds (`collectAccountExport`),
 * with credentials redacted and a tamper-evident SHA-256 digest.
 */
export default new Action({
  name: 'GdprExportAction',
  description: 'Download GDPR Art. 15/20 personal data export for the signed-in farmer',
  method: 'GET',

  async handle(request: RequestInstance) {
    await rateLimit('account-gdpr-export', 10).per('hour')

    const farmer = await userFromNativeRequest(request as unknown as { headers: Headers })
    if (!farmer?.id)
      return new Response(null, { status: 401, headers: PRIVATE_JSON })
    // A support view is there to look at pages, not to carry the whole account away.
    if (farmer.impersonation)
      return Response.json({ ok: false, code: 'impersonation_read_only', message: 'A support view cannot export an account. The person can do that themselves.' }, { status: 403, headers: PRIVATE_JSON })

    const confirm = requireRecentConfirmation(request, Number(farmer.id), '/account#privacy', PRIVATE_JSON)
    if (confirm)
      return confirm

    // Every row of every category, or nothing: an export missing rows it
    // could not read would look complete and not be.
    let categories: Record<string, unknown>
    try {
      categories = await collectAccountExport({ id: Number(farmer.id), name: String(farmer.name ?? ''), email: String(farmer.email ?? ''), emailVerified: Boolean(farmer.emailVerified) })
    }
    catch (err) {
      log.error(`[gdpr-export] export of user ${farmer.id} failed: ${err instanceof Error ? err.message : String(err)}`)
      return Response.json({ ok: false, message: 'The export could not be prepared right now. Try again shortly.' }, { status: 503, headers: PRIVATE_JSON })
    }
    const pkg = buildFarmerGdprExport(Number(farmer.id), categories)
    try {
      const farmIds = await ownedFarmIds(farmer)
      const actor = String(farmer.email ?? `user:${farmer.id}`)
      for (const farmId of farmIds) {
        recordHoldingAudit(farmId, {
          actor,
          action: 'account.gdpr_export.downloaded',
          target: `user:${farmer.id}`,
          metadata: { exportSha256: pkg.exportSha256 },
        })
      }
    }
    catch {
      // Never block an Art. 15/20 subject access download if audit logging fails.
    }

    return Response.json(pkg, {
      headers: {
        ...PRIVATE_JSON,
        'Content-Disposition': `attachment; filename="openfarming-gdpr-export-user-${farmer.id}.json"`,
      },
    })
  },
})
