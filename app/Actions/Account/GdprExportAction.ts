import { Action } from '@stacksjs/actions'
import { rateLimit } from '@stacksjs/router'
import { visitsFor } from '../../Support/account'
import { buildFarmerGdprExport } from '../../Support/account-gdpr'
import { everyDetectionFor, everyFlightFor, farmsFor, fieldsFor } from '../../Support/dashboard'
import { everyMoveFor } from '../../Support/herding/moves'
import { securityOverviewFor } from '../../Support/security/incidents'
import { userFromNativeRequest } from '../../Support/session'

const PRIVATE_JSON = { 'Cache-Control': 'private, no-store', 'Vary': 'Cookie, Authorization' }

/**
 * `GET /api/account/gdpr-export`
 *
 * Self-service GDPR Art. 15 (Right of Access) & Art. 20 (Data Portability)
 * JSON archive for the signed-in farmer with automatic credential redaction
 * and a tamper-evident SHA-256 digest.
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

    const holdings = await farmsFor(Number(farmer.id))
    const visits = await visitsFor(farmer.email, { verified: farmer.emailVerified })

    const holdingBundles = await Promise.all(holdings.map(async (h) => {
      // An access request covers all of the farmer's data, so these read every
      // row rather than the newest page the dashboard shows.
      const [fields, flights, detections, herdingMoves, security] = await Promise.all([
        fieldsFor(h.id),
        everyFlightFor(h.id),
        everyDetectionFor(h.id),
        everyMoveFor([h.id]),
        securityOverviewFor(h.id),
      ])
      return { holding: h, fields, flights, detections, herdingMoves, security }
    }))

    const pkg = buildFarmerGdprExport(Number(farmer.id), {
      profile: {
        id: farmer.id,
        name: farmer.name,
        email: farmer.email,
        emailVerified: farmer.emailVerified,
      },
      visitRequests: visits,
      holdings: holdingBundles,
    })

    return Response.json(pkg, {
      headers: {
        ...PRIVATE_JSON,
        'Content-Disposition': `attachment; filename="openfarming-gdpr-export-user-${farmer.id}.json"`,
      },
    })
  },
})
