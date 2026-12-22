import { Action } from '@stacksjs/actions'
import { farmIdsWithScope } from '../../Support/dashboard'
import { holdingId } from '../../Support/farmer-ownership'
import { movesFor } from '../../Support/herding/moves'
import { userFromNativeRequest } from '../../Support/session'

const PRIVATE_JSON = { 'Cache-Control': 'private, no-store', 'Vary': 'Cookie, Authorization' }
const PAGE_SIZE = 200

/**
 * `GET /api/herding`
 *
 * Moves across the caller's owned holdings, newest first, a page at a time.
 * `hasMore` says older ones exist; `nextBeforeId` is the `before_id` to ask for them.
 */
export default new Action({
  name: 'HerdingIndexAction',
  description: 'The herding move log for the farmer’s holding',
  method: 'GET',

  async handle(request: RequestInstance) {
    const farmer = await userFromNativeRequest(request as unknown as { headers: Headers })
    if (!farmer?.id)
      return new Response(null, { status: 401, headers: PRIVATE_JSON })

    const ownedIds = await farmIdsWithScope(farmer, 'herding:read')
    if (ownedIds.length === 0)
      return Response.json({ success: false, message: 'This account has no holding yet.' }, { status: 403, headers: PRIVATE_JSON })

    const beforeRaw = request.get('before_id')
    const beforeId = beforeRaw == null || beforeRaw === '' ? undefined : holdingId(beforeRaw)
    if (beforeId === null)
      return Response.json({ success: false, message: 'before_id must be a move ID.' }, { status: 422, headers: PRIVATE_JSON })

    const rows = await movesFor(ownedIds, new Date(), PAGE_SIZE + 1, beforeId)
    const hasMore = rows.length > PAGE_SIZE
    const moves = rows.slice(0, PAGE_SIZE)
    const nextBeforeId = hasMore ? Number(moves[moves.length - 1]!.id) : null

    return Response.json({ data: moves, count: moves.length, hasMore, nextBeforeId }, { headers: PRIVATE_JSON })
  },
})
