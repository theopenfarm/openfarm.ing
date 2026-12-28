import { Action } from '@stacksjs/actions'
import { requestLocale } from '../../Support/account-preferences'
import { holdingId } from '../../Support/farmer-ownership'
import { addListing, fileReport, removeReview, saveReview, setFollowing } from '../../Support/farms/community'
import { notifyReview, notifyStaff } from '../../Support/farms/notifications'
import { publicProfile } from '../../Support/farms/profiles'
import { answer, guardPost, holdingsOf, personPosting, slugParam, visitorOf } from '../../Support/farms/request'

const GONE = { e: 'unavailable', status: 404, message: 'Farm not found.' } as const

/** `POST /api/farm-profiles/{slug}/follow`; `following=0` stops. */
export const FarmFollowAction = new Action({
  name: 'FarmFollowAction',
  description: 'Follow a farm, or stop following it',
  method: 'POST',

  async handle(request: RequestInstance) {
    const page = request.get('from') === 'following' ? '/following' : `/farms/${slugParam(request)}`
    const person = await personPosting(request, ['farm-follow', 60, 'minute'], page)
    if (person instanceof Response)
      return person
    const sent = request.get('following')
    const following = !(sent === '0' || sent === 0 || sent === false || sent === 'false')
    const done = await setFollowing(slugParam(request), Number(person.id), following)
    return done
      ? answer(request, page, { ok: following ? 'followed' : 'unfollowed', body: { following, followers: done.followers } })
      : answer(request, '/farms', GONE)
  },
})

const REVIEW_REFUSALS = {
  none: GONE,
  unclaimed: { e: 'review_unclaimed', status: 409, message: 'Only a farm that runs its own page can be reviewed.' },
  own: { e: 'review_own', status: 403, message: 'You cannot review a farm you work on.' },
  invalid: { e: 'review_invalid', status: 422, message: 'Give 1 to 5 stars and write 10 to 2000 characters.' },
} as const

/** `POST /api/farm-profiles/{slug}/reviews` */
export const FarmReviewSaveAction = new Action({
  name: 'FarmReviewSaveAction',
  description: 'Review a farm, or change one\'s own review',
  method: 'POST',

  async handle(request: RequestInstance) {
    const page = `/farms/${slugParam(request)}`
    const person = await personPosting(request, ['farm-review', 10, 'hour'], page, { verified: true })
    if (person instanceof Response)
      return person
    const saved = await saveReview(slugParam(request), Number(person.id), (await holdingsOf(person)).team, { rating: request.get('rating'), body: request.get('body') })
    if (!saved.ok)
      return answer(request, saved.reason === 'none' ? '/farms' : `${page}#reviews`, REVIEW_REFUSALS[saved.reason])
    if (saved.isNew)
      await notifyReview(saved.id)
    return answer(request, `${page}#reviews`, { ok: 'reviewed', status: saved.isNew ? 201 : 200, body: { id: saved.id } })
  },
})

/** `POST /api/farm-profiles/{slug}/reviews/remove` */
export const FarmReviewRemoveAction = new Action({
  name: 'FarmReviewRemoveAction',
  description: 'Remove one\'s own review of a farm',
  method: 'POST',

  async handle(request: RequestInstance) {
    const page = `/farms/${slugParam(request)}`
    const person = await personPosting(request, ['farm-review', 10, 'hour'], page)
    if (person instanceof Response)
      return person
    return await removeReview(slugParam(request), Number(person.id))
      ? answer(request, `${page}#reviews`, { ok: 'review_removed' })
      : answer(request, page, { ...GONE, message: 'You have no review of this farm.' })
  },
})

/** `POST /api/farm-profiles/{slug}/report`, open to everybody: a notice must not need an account. */
export const FarmReportAction = new Action({
  name: 'FarmReportAction',
  description: 'Report a farm page, or a photo, post or review on it',
  method: 'POST',

  async handle(request: RequestInstance) {
    const refused = await guardPost(request, ['farm-report', 10, 'hour'])
    if (refused)
      return refused
    const page = `/farms/${slugParam(request)}`
    const person = await visitorOf(request)
    const filed = await fileReport(slugParam(request), person?.id ? Number(person.id) : null, {
      subject: request.get('subject'),
      subjectId: holdingId(request.get('subject_id')),
      reason: request.get('reason'),
      details: request.get('details'),
      email: request.get('email'),
      locale: requestLocale(request),
    })
    if (!filed.ok)
      return filed.reason === 'none' ? answer(request, '/farms', GONE) : answer(request, `${page}#report`, { e: 'report_invalid', status: 422, message: 'Give a reason and say in at least 10 characters what is wrong.' })
    await notifyStaff('report', filed.id, (await publicProfile(slugParam(request)))?.name ?? '')
    return answer(request, `${page}#report`, { ok: 'reported', status: 201, body: { id: filed.id } })
  },
})

const SUGGEST_REFUSALS = {
  name: { status: 422, message: 'Give the farm\'s name.' },
  place: { status: 422, message: 'Give the region and the town.' },
  source: { status: 422, message: 'Give the address of a public page about the farm.' },
  contact: { status: 422, message: 'The website, email address or phone number cannot be read.' },
  known: { status: 409, message: 'This farm is listed or waiting already.' },
} as const

/** `POST /api/farm-profiles/suggest` */
export const FarmSuggestAction = new Action({
  name: 'FarmSuggestAction',
  description: 'Suggest a farm for the directory',
  method: 'POST',

  async handle(request: RequestInstance) {
    const page = '/farms/suggest'
    const person = await personPosting(request, ['farm-suggest', 10, 'day'], page, { verified: true })
    if (person instanceof Response)
      return person
    const added = await addListing(Number(person.id), key => request.get(key))
    if (!added.ok) {
      const slug = added.slug ? `?farm=${added.slug}` : ''
      return answer(request, `${page}${slug}`, { e: added.reason, ...SUGGEST_REFUSALS[added.reason] })
    }
    await notifyStaff('listing', added.id, String(request.get('name') ?? '').slice(0, 160))
    return answer(request, page, { ok: 'suggested', status: 201, body: { id: added.id } })
  },
})
