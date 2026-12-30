import { Action } from '@stacksjs/actions'
import { requestLocale } from '../../Support/account-preferences'
import { holdingId } from '../../Support/farmer-ownership'
import { addListing, fileReport, setFollowing } from '../../Support/farms/community'
import { notifyQuestion, notifyReview, notifyStaff } from '../../Support/farms/notifications'
import { publicProfile } from '../../Support/farms/profiles'
import { askFarm, removeQuestion } from '../../Support/farms/questions'
import { readRequestPhoto } from '../../Support/request-uploads'
import { removeReview, saveReview, setHelpful } from '../../Support/farms/reviews'
import { answer, guardPost, holdingsOf, personPosting, slugParam, visitorOf } from '../../Support/farms/request'
import { countVisit, isVisit } from '../../Support/farms/visits'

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
  photo: { e: 'review_photo', status: 422, message: 'Provide the photo as a base64url-encoded JPEG of at most 750 KB.' },
  photo_full: { e: 'review_photo_full', status: 409, message: 'A review has room for 4 photos. Remove one first.' },
} as const

/**
 * `POST /api/farm-profiles/{slug}/reviews`, with `product_id` for one of its
 * products. One picture at a time, since a request holds no more.
 */
export const FarmReviewSaveAction = new Action({
  name: 'FarmReviewSaveAction',
  description: 'Review a farm or one of its products, or change one\'s own review',
  method: 'POST',

  async handle(request: RequestInstance) {
    const named = String(request.get('product_id') || '0')
    const productId = named === '0' ? 0 : holdingId(named)
    const page = `/farms/${slugParam(request)}${productId ? `?about=${productId}` : ''}`
    const person = await personPosting(request, ['farm-review', 30, 'hour'], page, { verified: true })
    if (person instanceof Response)
      return person
    if (productId === null)
      return answer(request, `${page}#write`, REVIEW_REFUSALS.invalid)
    const uploadedPhoto = await readRequestPhoto(request)
    if (uploadedPhoto.present && !uploadedPhoto.bytes)
      return answer(request, `${page}#write`, REVIEW_REFUSALS.photo)
    const saved = await saveReview(slugParam(request), Number(person.id), (await holdingsOf(person)).team, { rating: request.get('rating'), body: request.get('body'), productId, photo: uploadedPhoto.bytes, removes: id => Boolean(request.get(`remove_photo_${id}`)) })
    if (!saved.ok)
      return answer(request, saved.reason === 'none' ? '/farms' : `${page}#write`, REVIEW_REFUSALS[saved.reason])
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
    const person = await personPosting(request, ['farm-review', 30, 'hour'], page)
    if (person instanceof Response)
      return person
    return await removeReview(slugParam(request), Number(person.id), holdingId(request.get('product_id')) ?? 0)
      ? answer(request, `${page}#reviews`, { ok: 'review_removed' })
      : answer(request, page, { ...GONE, message: 'You have no review of this farm.' })
  },
})

/** `POST /api/farm-profiles/{slug}/reviews/{id}/helpful`; `helpful=0` takes it back. */
export const FarmReviewHelpfulAction = new Action({
  name: 'FarmReviewHelpfulAction',
  description: 'Say that a review was helpful, or take that back',
  method: 'POST',

  async handle(request: RequestInstance) {
    const reviewId = holdingId(request.getParam('id'))
    const page = `/farms/${slugParam(request)}#review-${reviewId ?? 0}`
    const person = await personPosting(request, ['farm-helpful', 60, 'minute'], page)
    if (person instanceof Response)
      return person
    const sent = request.get('helpful')
    const helpful = !(sent === '0' || sent === 0 || sent === false || sent === 'false')
    const done = reviewId ? await setHelpful(slugParam(request), reviewId, Number(person.id), (await holdingsOf(person)).team, helpful) : { ok: false as const, reason: 'none' as const }
    if (!done.ok)
      return answer(request, page, done.reason === 'none' ? { ...GONE, message: 'Review not found.' } : { e: 'helpful_own', status: 403, message: 'You cannot vote for your own words or your own farm.' })
    return answer(request, page, { ok: helpful ? 'helpful' : 'unhelpful', body: { helpful: done.helpful, mine: helpful } })
  },
})

const QUESTION_REFUSALS = {
  none: GONE,
  unclaimed: { e: 'question_unclaimed', status: 409, message: 'Only a farm that runs its own page can be asked.' },
  own: { e: 'question_own', status: 403, message: 'You cannot ask a farm you work on.' },
  invalid: { e: 'question_invalid', status: 422, message: 'Write your question in 8 to 500 characters.' },
  waiting: { e: 'question_waiting', status: 409, message: 'Three of your questions wait for this farm already.' },
} as const

/** `POST /api/farm-profiles/{slug}/questions` */
export const FarmQuestionAskAction = new Action({
  name: 'FarmQuestionAskAction',
  description: 'Ask a farm something',
  method: 'POST',

  async handle(request: RequestInstance) {
    const page = `/farms/${slugParam(request)}#ask`
    const person = await personPosting(request, ['farm-question', 20, 'hour'], page, { verified: true })
    if (person instanceof Response)
      return person
    const asked = await askFarm(slugParam(request), Number(person.id), (await holdingsOf(person)).team, request.get('body'))
    if (!asked.ok)
      return answer(request, asked.reason === 'none' ? '/farms' : page, QUESTION_REFUSALS[asked.reason])
    if (asked.isNew)
      await notifyQuestion(asked.id)
    return answer(request, `/farms/${slugParam(request)}#questions`, { ok: 'asked', status: asked.isNew ? 201 : 200, body: { id: asked.id } })
  },
})

/** `POST /api/farm-profiles/{slug}/questions/{id}/remove` */
export const FarmQuestionRemoveAction = new Action({
  name: 'FarmQuestionRemoveAction',
  description: 'Take back one\'s own question to a farm',
  method: 'POST',

  async handle(request: RequestInstance) {
    const page = `/farms/${slugParam(request)}#questions`
    const person = await personPosting(request, ['farm-question', 20, 'hour'], page)
    if (person instanceof Response)
      return person
    const questionId = holdingId(request.getParam('id'))
    return questionId && await removeQuestion(slugParam(request), questionId, Number(person.id))
      ? answer(request, page, { ok: 'question_removed' })
      : answer(request, page, { ...GONE, message: 'You have no such question here.' })
  },
})

/**
 * `POST /api/farm-profiles/{slug}/visits` with `what`: `view`, `directions`,
 * `contact` or `link`. Sent by the page itself. Adds one to a sum and keeps
 * nothing else; the farm's own people are not counted.
 */
export const FarmVisitCountAction = new Action({
  name: 'FarmVisitCountAction',
  description: 'Count one look at a farm\'s page, or one use of its contact details',
  method: 'POST',

  async handle(request: RequestInstance) {
    const refused = await guardPost(request, ['farm-visit', 60, 'minute'])
    if (refused)
      return refused
    const what = request.get('what')
    const farm = isVisit(what) ? await publicProfile(slugParam(request)) : null
    if (farm && isVisit(what)) {
      const person = await visitorOf(request)
      const own = person?.id && farm.farmId ? (await holdingsOf(person)).team.includes(farm.farmId) : false
      if (!own)
        await countVisit(farm.id, what)
    }
    return new Response(null, { status: 204, headers: { 'Cache-Control': 'no-store' } })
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
