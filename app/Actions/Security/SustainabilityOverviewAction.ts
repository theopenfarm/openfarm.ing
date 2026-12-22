import { Action } from '@stacksjs/actions'
import { holdingReport } from '../../Support/agronomy/holding-report'
import { holdingForAction } from '../../Support/holding-request'
import { userFromNativeRequest } from '../../Support/session'

const PRIVATE_HEADERS = { 'Cache-Control': 'private, no-store', 'Vary': 'Cookie, Authorization' }

/**
 * `GET /api/sustainability`
 *
 * Computes the holding's real input-savings, CO2e avoidance, and
 * Düngeverordnung / EU GAP eco-scheme ledger, supporting JSON and CSV exports.
 */
export default new Action({
  name: 'SustainabilityOverviewAction',
  description: 'Return holding sustainability, herbicide savings, and Düngeverordnung compliance ledger',
  method: 'GET',

  async handle(request: RequestInstance) {
    const farmer = await userFromNativeRequest(request as unknown as { headers: Headers })
    if (!farmer?.id)
      return new Response(null, { status: 401, headers: PRIVATE_HEADERS })

    const access = await holdingForAction(request, farmer, 'sustainability:read')
    if (!access.ok)
      return Response.json({ ok: false, message: access.message }, { status: access.status, headers: PRIVATE_HEADERS })
    const selectedFarmId = access.farm.id

    const report = await holdingReport(selectedFarmId, access.farm.name).catch(() => null)
    if (!report)
      return Response.json({ ok: false, message: 'Check reporting sources and reconcile missing application evidence.' }, { status: 503, headers: PRIVATE_HEADERS })
    const { ledger, activity } = report

    if (String(request.get('format') ?? '').toLowerCase() === 'csv') {
      return new Response(ledger.csvRows, {
        status: 200,
        headers: {
          ...PRIVATE_HEADERS,
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': `attachment; filename="sustainability-ledger-farm-${selectedFarmId}.csv"`,
        },
      })
    }

    return Response.json({ ok: true, data: { ...ledger, activity } }, { headers: PRIVATE_HEADERS })
  },
})
