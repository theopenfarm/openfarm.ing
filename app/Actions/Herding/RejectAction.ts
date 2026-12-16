import { Action } from '@stacksjs/actions'
import { rateLimit } from '@stacksjs/router'
import { farmFor } from '../../Support/dashboard'
import { seeOther, wantsHtml } from '../../Support/formResponse'
import { rejectMove } from '../../Support/herding/moves'
import { isSameOriginRequest, sameOriginRejection } from '../../Support/sameOrigin'
import { userFromRequest } from '../../Support/session'

/**
 * `POST /api/herding/{id}/reject`
 *
 * Decline a planned herding proposal without ever authorising it.
 */
export default new Action({
  name: 'HerdingRejectAction',
  description: 'Decline one planned herding move without authorising it',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()

    await rateLimit('herding-reject', 60).per('minute')

    const farmer = await userFromRequest(request as unknown as { headers: Headers })
    if (!farmer?.id)
      return wantsHtml(request) ? seeOther('/login') : new Response(null, { status: 401 })

    const farm = await farmFor(Number(farmer.id))
    if (!farm?.id) {
      return wantsHtml(request)
        ? seeOther('/dashboard?e=noholding')
        : Response.json({ success: false, message: 'This account has no holding yet.' }, { status: 403 })
    }

    const result = await rejectMove(
      farm.id,
      Number(request.getParam('id') ?? request.get('id')),
      String(request.get('reason') ?? 'Declined from the dashboard.'),
    )

    if (wantsHtml(request))
      return seeOther(result.ok ? '/dashboard/herding?ok=rejected' : '/dashboard/herding?e=reject')

    if (!result.ok)
      return Response.json({ success: false, message: result.error }, { status: result.status ?? 409 })

    return Response.json({ data: result.move })
  },
})
