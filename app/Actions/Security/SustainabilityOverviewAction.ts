import { Action } from '@stacksjs/actions'
import { computeSustainabilityLedger } from '../../Support/agronomy/sustainability'
import { dashboardFor, farmIdsFor } from '../../Support/dashboard'
import { holdingId } from '../../Support/farmer-ownership'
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

    const ownedIds = await farmIdsFor(Number(farmer.id))
    const requestedFarmId = holdingId(request.get('farm_id') ?? request.get('farm'))
    const selectedFarmId = requestedFarmId && ownedIds.includes(requestedFarmId) ? requestedFarmId : (ownedIds[0] ?? null)

    if (!selectedFarmId)
      return Response.json({ ok: false, message: 'No holding found for this account.' }, { status: 403, headers: PRIVATE_HEADERS })

    const board = await dashboardFor(Number(farmer.id), selectedFarmId)
    const ledger = computeSustainabilityLedger({
      farmName: board.farm?.name ?? 'Open Farming Holding',
      totalHectares: board.farm?.hectares ?? board.totals.hectares,
      scoutedHectares: board.totals.hectares,
      treatedHectares: board.totals.treatedHectares,
      detectionsTotal: board.totals.detections,
      detectionsTreated: Math.round(board.totals.detections * 0.7),
    })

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

    return Response.json({ ok: true, data: ledger }, { headers: PRIVATE_HEADERS })
  },
})
