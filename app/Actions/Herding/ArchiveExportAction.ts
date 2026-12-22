import { Action } from '@stacksjs/actions'
import { rateLimit } from '@stacksjs/router'
import { farmIdsWithScope, farmWithScope } from '../../Support/dashboard'
import { holdingId } from '../../Support/farmer-ownership'
import { everyMoveFor } from '../../Support/herding/moves'
import { sanitizeCsvCell } from '../../Support/interoperability'
import { userFromNativeRequest } from '../../Support/session'

const PRIVATE_HEADERS = { 'Cache-Control': 'private, no-store' }

function csvSafeCell(value: unknown): string {
  return sanitizeCsvCell(value)
}

/**
 * `GET /api/herding/export?format=csv|json`
 *
 * Holding-scoped TierSchG annual archive export of completed and aborted
 * herding moves for veterinary / authority inspection.
 */
export default new Action({
  name: 'HerdingArchiveExportAction',
  description: 'Export completed herding moves as a formula-safe TierSchG CSV or Audit JSON archive',
  method: 'GET',

  async handle(request: RequestInstance) {
    await rateLimit('herding-export', 30).per('minute')

    const farmer = await userFromNativeRequest(request as unknown as { headers: Headers })
    if (!farmer?.id)
      return new Response(null, { status: 401, headers: PRIVATE_HEADERS })

    const ownedIds = await farmIdsWithScope(farmer, 'herding:read')
    const requestedFarmId = holdingId(request.get('farm') ?? request.get('farm_id'))
    if (requestedFarmId !== null && !ownedIds.includes(requestedFarmId))
      return Response.json({ success: false, message: 'Specified holding is not in scope.' }, { status: 403, headers: PRIVATE_HEADERS })
    const farm = await farmWithScope(farmer, requestedFarmId, 'herding:read')
    if (!farm)
      return Response.json({ success: false, message: 'No holding found for this account.' }, { status: 403, headers: PRIVATE_HEADERS })

    // The archive a TierSchG inspection reads is the whole history.
    const all = await everyMoveFor(farm.id, new Date())
    const history = all.filter(move => !['planned', 'authorised', 'flying'].includes(String(move.status ?? '')))
    const format = String(request.get('format') ?? 'csv').trim().toLowerCase()

    if (format === 'json') {
      const payload = {
        schema: 'openfarming.herding.archive.v1',
        exportedAt: new Date().toISOString(),
        farmId: farm.id,
        farmName: farm.name,
        moveCount: history.length,
        moves: history,
      }
      return new Response(JSON.stringify(payload, null, 2), {
        status: 200,
        headers: {
          ...PRIVATE_HEADERS,
          'Content-Type': 'application/json; charset=utf-8',
          'Content-Disposition': `attachment; filename="openfarming-herding-archive-farm-${farm.id}.json"`,
        },
      })
    }

    const header = [
      'move_id',
      'herd',
      'from_block',
      'to_block',
      'status',
      'stockmanship_score',
      'fleet_mode',
      'closest_approach_m',
      'peak_mob_speed_ms',
      'peak_received_spl_db',
      'peak_altitude_m',
      'ease_offs',
      'stragglers',
      'completed_at',
      'abort_reason',
    ]
    const lines = [
      header.join(','),
      ...history.map((move) => {
        const out = (move.outcome ?? {}) as Record<string, unknown>
        return [
          move.id,
          move.herd,
          move.from,
          move.to,
          move.status,
          move.stockmanshipScore ?? '',
          move.fleetMode,
          out.closestApproachM ?? '',
          out.peakMobSpeedMs ?? '',
          out.peakReceivedSplDb ?? '',
          out.peakAltitudeM ?? '',
          out.easeOffs ?? '',
          out.stragglers ?? '',
          move.completedAt ?? '',
          move.abortReason ?? '',
        ].map(csvSafeCell).join(',')
      }),
    ]

    return new Response(`${lines.join('\n')}\n`, {
      status: 200,
      headers: {
        ...PRIVATE_HEADERS,
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="openfarming-herding-archive-farm-${farm.id}.csv"`,
      },
    })
  },
})
