import { Action } from '@stacksjs/actions'
import { log } from '@stacksjs/logging'
import { emailPasswordLink, PEOPLE_PAGE } from '../../Support/admin/people'
import { updateVisitRequest, VISITS_PAGE, visitStatus } from '../../Support/admin/visit-requests'
import { holdingId } from '../../Support/farmer-ownership'
import { answer, staffPosting } from '../../Support/farms/request'
import { STAFF_PAGE } from '../../Support/staff-invitations'

/** What administrators do on their own pages of the dashboard. */

/** `POST /api/dashboard/requests/{id}` with `status` and `note`. */
export const VisitRequestUpdateAction = new Action({
  name: 'VisitRequestUpdateAction',
  description: 'Write down where a visit request stands',
  method: 'POST',

  async handle(request: RequestInstance) {
    const staff = await staffPosting(request)
    if (staff instanceof Response)
      return staff
    const id = holdingId(request.getParam('id'))
    const status = visitStatus(request.get('status'))
    // Back to the list as it was: the filter is one of the known ones, or none.
    const shown = visitStatus(request.get('shown'))
    const page = `${VISITS_PAGE}?status=${shown ?? 'all'}`
    if (!id || !status || !await updateVisitRequest(id, { status, note: request.get('note') }, Number(staff.id)))
      return answer(request, page, { e: 'gone', status: 404, message: 'That request is not there any more.' })
    return answer(request, page, { ok: 'saved' })
  },
})

/** `POST /api/dashboard/people/{id}/password-link` */
export const PasswordLinkAction = new Action({
  name: 'PasswordLinkAction',
  description: 'Email somebody a link to choose a password',
  method: 'POST',

  async handle(request: RequestInstance) {
    const staff = await staffPosting(request)
    if (staff instanceof Response)
      return staff
    const page = request.get('from') === 'staff' ? STAFF_PAGE : PEOPLE_PAGE
    const id = holdingId(request.getParam('id'))
    const outcome = id ? await emailPasswordLink(id) : 'gone'
    if (outcome === 'gone')
      return answer(request, page, { e: 'gone', status: 404, message: 'That account cannot sign in.' })
    if (outcome === 'wait')
      return answer(request, page, { e: 'wait', status: 429, message: 'A link went out a moment ago. Wait a minute before sending another.' })
    log.info(`[staff] password link for user ${id} sent by staff ${staff.id}`)
    return answer(request, page, { ok: 'link' })
  },
})
