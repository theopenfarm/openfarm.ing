import { Action } from '@stacksjs/actions'
import { farmIdsWithScope } from '../../Support/dashboard'
import { movesFor } from '../../Support/herding/moves'
import { userFromNativeRequest } from '../../Support/session'

const PRIVATE_JSON = { 'Cache-Control': 'private, no-store', 'Vary': 'Cookie, Authorization' }

/**
 * `GET /api/herding`
 *
 * Every recent move across the caller's owned holdings, newest first.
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

    const moves = await movesFor(ownedIds)

    return Response.json({ data: moves, count: moves.length }, { headers: PRIVATE_JSON })
  },
})
