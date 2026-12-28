import type { SignedInFarmer } from '../../Support/session'
import { Action } from '@stacksjs/actions'
import { db } from '@stacksjs/database'
import SendStaffInvitationJob from '../../Jobs/SendStaffInvitation'
import { requestLocale } from '../../Support/account-preferences'
import { holdingId } from '../../Support/farmer-ownership'
import { answer, personPosting, PRIVATE_JSON } from '../../Support/farms/request'
import { seeOther, wantsHtml } from '../../Support/formResponse'
import { acceptInvitation, INVITATION_PAGE, inviteAdministrator, isAdministratorNow, removeAdministrator, STAFF_PAGE, tellAdministrators, withdrawInvitation } from '../../Support/staff-invitations'
import { requireRecentConfirmation } from '../../Support/step-up'

const INVITE_REFUSALS = {
  email: { e: 'email', status: 422, message: 'Enter a valid email address.' },
  already: { e: 'already', status: 409, message: 'That person is an administrator already.' },
  limit: { e: 'limit', status: 409, message: 'Too many invitations are open. Withdraw one first.' },
} as const

/** An administrator, confirmed at the keyboard within the last minutes, or the refusal. Nobody else learns that the page exists. */
async function administrator(request: RequestInstance): Promise<SignedInFarmer | Response> {
  const person = await personPosting(request, ['staff-access', 30, 'hour'], STAFF_PAGE)
  if (person instanceof Response)
    return person
  if (!person.emailVerified || !await isAdministratorNow(Number(person.id)))
    return wantsHtml(request) ? seeOther('/dashboard', request) : Response.json({ ok: false, message: 'Not found.' }, { status: 404, headers: PRIVATE_JSON })
  return requireRecentConfirmation(request, Number(person.id), STAFF_PAGE, PRIVATE_JSON) ?? person
}

/** `POST /api/dashboard/staff/invitations` */
export const StaffInviteAction = new Action({
  name: 'StaffInviteAction',
  description: 'Invite somebody by email to become an administrator',
  method: 'POST',

  async handle(request: RequestInstance) {
    const actor = await administrator(request)
    if (actor instanceof Response)
      return actor
    const invited = await inviteAdministrator(request.get('email'), Number(actor.id))
    if (!invited.ok)
      return answer(request, STAFF_PAGE, INVITE_REFUSALS[invited.reason])
    await SendStaffInvitationJob.dispatch({ invitationId: invited.id, locale: requestLocale(request) })
    return answer(request, STAFF_PAGE, { ok: 'invited', status: 201, body: { id: invited.id } })
  },
})

/** `POST /api/dashboard/staff/invitations/{id}/withdraw` */
export const StaffInvitationWithdrawAction = new Action({
  name: 'StaffInvitationWithdrawAction',
  description: 'Take back an invitation to become an administrator',
  method: 'POST',

  async handle(request: RequestInstance) {
    const actor = await administrator(request)
    if (actor instanceof Response)
      return actor
    const id = holdingId(request.getParam('id'))
    return id !== null && await withdrawInvitation(id)
      ? answer(request, STAFF_PAGE, { ok: 'withdrawn' })
      : answer(request, STAFF_PAGE, { e: 'gone', status: 404, message: 'That invitation is not open any more.' })
  },
})

/** `POST /api/dashboard/staff/{id}/remove` */
export const StaffRemoveAction = new Action({
  name: 'StaffRemoveAction',
  description: 'Take administrator access from somebody',
  method: 'POST',

  async handle(request: RequestInstance) {
    const actor = await administrator(request)
    if (actor instanceof Response)
      return actor
    const id = holdingId(request.getParam('id'))
    const outcome = id === null ? 'gone' : await removeAdministrator(id, Number(actor.id))
    if (outcome === 'self')
      return answer(request, STAFF_PAGE, { e: 'self', status: 409, message: 'Ask another administrator to remove you.' })
    if (id === null || outcome === 'gone')
      return answer(request, STAFF_PAGE, { e: 'gone', status: 404, message: 'That person is not an administrator.' })
    const person = await db.selectFrom('users').select(['email']).where('id', '=', id).executeTakeFirst()
    await tellAdministrators('removed', { id, email: String(person?.email ?? '') }, Number(actor.id))
    return answer(request, STAFF_PAGE, { ok: 'removed' })
  },
})

const ACCEPT_REFUSALS = {
  unverified: { e: 'verify', status: 403, message: 'Confirm your email address first.' },
  two_factor: { e: 'two_factor', status: 403, message: 'Turn on two-factor sign-in first.' },
  gone: { e: 'gone', status: 404, message: 'There is no open invitation for your address.' },
} as const

/** `POST /api/account/admin-invitation/accept` */
export const StaffInvitationAcceptAction = new Action({
  name: 'StaffInvitationAcceptAction',
  description: 'Accept the invitation to become an administrator',
  method: 'POST',

  async handle(request: RequestInstance) {
    const person = await personPosting(request, ['staff-invitation', 20, 'hour'], INVITATION_PAGE)
    if (person instanceof Response)
      return person
    const confirm = requireRecentConfirmation(request, Number(person.id), INVITATION_PAGE, PRIVATE_JSON)
    if (confirm)
      return confirm
    const outcome = await acceptInvitation(person)
    if (outcome !== 'accepted')
      return answer(request, INVITATION_PAGE, ACCEPT_REFUSALS[outcome])
    await tellAdministrators('joined', { id: Number(person.id), email: person.email }, Number(person.id))
    return answer(request, STAFF_PAGE, { ok: 'joined' })
  },
})
