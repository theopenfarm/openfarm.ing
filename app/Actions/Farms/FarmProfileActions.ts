import { Action } from '@stacksjs/actions'
import { holdingId } from '../../Support/farmer-ownership'
import { addPost, removePost } from '../../Support/farms/community'
import { isProfileSection, readPosition, readPost, readProduct, readProfileSection } from '../../Support/farms/fields'
import { exactPosition, findAddress, setLocation } from '../../Support/farms/location'
import { notifyAnswer, notifyReviewReply, queuePostNotices } from '../../Support/farms/notifications'
import { addPhoto, changePhoto } from '../../Support/farms/photos'
import { removeProduct, saveProduct } from '../../Support/farms/products'
import { profileOfFarm, saveProfile, setPublished, startProfile } from '../../Support/farms/profiles'
import { answerQuestion } from '../../Support/farms/questions'
import { answer, personPosting, PRIVATE_JSON } from '../../Support/farms/request'
import { replyToReview } from '../../Support/farms/reviews'
import { readRequestPhoto } from '../../Support/request-uploads'
import { auditHoldingAction, holdingForAction, refuseHolding } from '../../Support/holding-request'
import type { SignedInFarmer } from '../../Support/session'

/** What a farm does with its own public page, on `/dashboard/profile`. */

const REFUSALS = {
  none: { status: 404, message: 'This holding has no public page you can change.' },
  section: { status: 422, message: 'Name the part to save: basics, contact, offer or hours.' },
  name: { status: 422, message: 'Give the farm\'s name in 2 to 160 characters.' },
  year: { status: 422, message: 'The founding year must be a year up to this one.' },
  hectares: { status: 422, message: 'The area must be a number of hectares.' },
  email: { status: 422, message: 'The email address cannot be read.' },
  phone: { status: 422, message: 'The phone number cannot be read.' },
  website: { status: 422, message: 'The website must be a web address.' },
  social: { status: 422, message: 'Give your Instagram, Facebook and YouTube pages as their address or as @name.' },
  hours: { status: 422, message: 'Write opening hours like 9:00-12:00, 14:00-18:00.' },
  special: { status: 422, message: 'Give each special day or break its first day, a last day that is not before it, and hours like 9:00-12:00 or none. No two may share a day.' },
  answer: { status: 422, message: 'Write an answer first.' },
  incomplete: { status: 409, message: 'Write what your farm is about and where it is before you publish.' },
  hidden: { status: 403, message: 'This page was taken offline by our team.' },
  photo: { status: 422, message: 'Provide the photo as a base64url-encoded JPEG of at most 750 KB.' },
  gallery_full: { status: 409, message: 'The gallery is full. Remove a photo first.' },
  photo_full: { status: 409, message: 'There is no room for more photos in posts. Remove an older post first.' },
  post: { status: 422, message: 'Give the post a title and a text, and an event its day. An end needs a beginning before it.' },
  too_many: { status: 429, message: 'That is enough posts for today.' },
  product_name: { status: 422, message: 'Give the product a name of 2 to 80 characters.' },
  price: { status: 422, message: 'Write the price like 3.50, or leave it empty.' },
  products_full: { status: 409, message: 'There is room for 40 products. Remove one first.' },
  position: { status: 422, message: 'Give a latitude and a longitude.' },
  address_missing: { status: 409, message: 'Save the farm\'s town, and best its street, before looking it up.' },
  address_unknown: { status: 404, message: 'The address was not found. Set the pin on the map instead.' },
  gone: { status: 404, message: 'That is no longer on your page.' },
} as const

interface Editor { person: SignedInFarmer, farmId: number, page: string }

const refuse = (request: RequestInstance, page: string, reason: keyof typeof REFUSALS) => answer(request, page, { e: reason, ...REFUSALS[reason] })

/** Whoever may change the page of the holding the request names. */
async function editor(request: RequestInstance, options: { verified?: boolean } = {}): Promise<Editor | Response> {
  const named = holdingId(request.get('farm_id'))
  const page = `/dashboard/profile${named ? `?farm=${named}` : ''}`
  const person = await personPosting(request, ['farm-page', 60, 'minute'], page, options)
  if (person instanceof Response)
    return person
  const access = await holdingForAction(request as unknown as Parameters<typeof holdingForAction>[0], person, 'profile:write')
  if (!access.ok)
    return refuseHolding(access, request, '/dashboard?e=noholding', PRIVATE_JSON)
  return { person, farmId: access.farm.id, page: `/dashboard/profile?farm=${access.farm.id}` }
}

function audit(request: RequestInstance, { person, farmId }: Editor, action: string, target: string): void {
  auditHoldingAction(request as unknown as { headers: Headers }, person, farmId, { action, target, outcome: 'allow' })
}

/** `POST /api/dashboard/profile/start` */
export const FarmProfileStartAction = new Action({
  name: 'FarmProfileStartAction',
  description: 'Start the public page of a holding as a draft',
  method: 'POST',

  async handle(request: RequestInstance) {
    const access = await editor(request)
    if (access instanceof Response)
      return access
    const started = await startProfile(access.farmId)
    if (!started)
      return refuse(request, access.page, 'none')
    if (started.created)
      audit(request, access, 'farm_page.started', `farm_profile:${started.id}`)
    return answer(request, access.page, { ok: 'started', status: started.created ? 201 : 200, body: { slug: started.slug } })
  },
})

/** `POST /api/dashboard/profile`: one section of the page, `basics`, `contact`, `offer` or `hours`. */
export const FarmProfileSaveAction = new Action({
  name: 'FarmProfileSaveAction',
  description: 'Save one section of a holding\'s public page',
  method: 'POST',

  async handle(request: RequestInstance) {
    const access = await editor(request)
    if (access instanceof Response)
      return access
    const section = request.get('section')
    if (!isProfileSection(section))
      return refuse(request, access.page, 'section')
    const page = `${access.page}#${section}`
    const input = readProfileSection(section, key => request.get(key))
    if (!input.ok)
      return refuse(request, page, input.reason)
    const { saved, verificationLost } = await saveProfile(access.farmId, input.values)
    if (!saved)
      return refuse(request, access.page, 'none')
    audit(request, access, 'farm_page.saved', section)
    return answer(request, page, { ok: verificationLost ? 'saved_unverified' : 'saved', body: { section, verificationLost } })
  },
})

/** `POST /api/dashboard/profile/publish`; `published=0` takes it offline. */
export const FarmProfilePublishAction = new Action({
  name: 'FarmProfilePublishAction',
  description: 'Put a holding\'s public page online, or take it offline',
  method: 'POST',

  async handle(request: RequestInstance) {
    const access = await editor(request, { verified: true })
    if (access instanceof Response)
      return access
    const sent = request.get('published')
    const outcome = await setPublished(access.farmId, !(sent === '0' || sent === 0 || sent === false || sent === 'false'))
    if (outcome !== 'published' && outcome !== 'unpublished')
      return refuse(request, access.page, outcome)
    audit(request, access, `farm_page.${outcome}`, `farm:${access.farmId}`)
    return answer(request, access.page, { ok: outcome, body: { published: outcome === 'published' } })
  },
})

/** `POST /api/dashboard/profile/photos` */
export const FarmPhotoAddAction = new Action({
  name: 'FarmPhotoAddAction',
  description: 'Add a cover, logo or gallery photo to a holding\'s public page',
  method: 'POST',

  async handle(request: RequestInstance) {
    const access = await editor(request)
    if (access instanceof Response)
      return access
    const page = `${access.page}#photos`
    const kind = (['cover', 'logo', 'gallery'] as const).find(id => id === request.get('kind')) ?? 'gallery'
    const uploadedPhoto = await readRequestPhoto(request)
    if (!uploadedPhoto.bytes)
      return refuse(request, page, 'photo')
    const added = await addPhoto(access.farmId, kind, uploadedPhoto.bytes, request.get('caption'))
    if (!added.ok)
      return refuse(request, page, added.reason)
    audit(request, access, 'farm_page.photo_added', `${kind}:${added.id}`)
    return answer(request, page, { ok: 'photo_added', status: 201, body: { id: added.id } })
  },
})

/** `POST /api/dashboard/profile/photos/{id}`: a new caption, or `remove=1`. */
export const FarmPhotoChangeAction = new Action({
  name: 'FarmPhotoChangeAction',
  description: 'Caption or remove a photo on a holding\'s public page',
  method: 'POST',

  async handle(request: RequestInstance) {
    const access = await editor(request)
    if (access instanceof Response)
      return access
    const page = `${access.page}#photos`
    const photoId = holdingId(request.getParam('id'))
    const remove = Boolean(request.get('remove'))
    if (!photoId || !await changePhoto(access.farmId, photoId, remove ? { remove } : { caption: request.get('caption') }))
      return refuse(request, page, 'gone')
    if (remove)
      audit(request, access, 'farm_page.photo_removed', `photo:${photoId}`)
    return answer(request, page, { ok: remove ? 'photo_removed' : 'photo_saved' })
  },
})

/** `POST /api/dashboard/profile/posts` */
export const FarmPostAddAction = new Action({
  name: 'FarmPostAddAction',
  description: 'Post news, a harvest, an offer or an event on a holding\'s public page',
  method: 'POST',

  async handle(request: RequestInstance) {
    const access = await editor(request, { verified: true })
    if (access instanceof Response)
      return access
    const page = `${access.page}#posts`
    const post = readPost(key => request.get(key))
    if (!post)
      return refuse(request, page, 'post')
    const uploadedPhoto = await readRequestPhoto(request)
    if (uploadedPhoto.present && !uploadedPhoto.bytes)
      return refuse(request, page, 'photo')
    const added = await addPost(access.farmId, Number(access.person.id), post, uploadedPhoto.bytes, request.get('caption'))
    if (!added.ok)
      return refuse(request, page, added.reason)
    audit(request, access, 'farm_page.posted', `post:${added.id}`)
    if (added.published)
      await queuePostNotices(added.id)
    return answer(request, page, { ok: 'posted', status: 201, body: { id: added.id } })
  },
})

/** `POST /api/dashboard/profile/posts/{id}/remove` */
export const FarmPostRemoveAction = new Action({
  name: 'FarmPostRemoveAction',
  description: 'Remove a post from a holding\'s public page',
  method: 'POST',

  async handle(request: RequestInstance) {
    const access = await editor(request)
    if (access instanceof Response)
      return access
    const page = `${access.page}#posts`
    const postId = holdingId(request.getParam('id'))
    if (!postId || !await removePost(access.farmId, postId))
      return refuse(request, page, 'gone')
    audit(request, access, 'farm_page.post_removed', `post:${postId}`)
    return answer(request, page, { ok: 'post_removed' })
  },
})

/** `POST /api/dashboard/profile/reviews/{id}/reply`; an empty reply takes it back. */
export const FarmReviewReplyAction = new Action({
  name: 'FarmReviewReplyAction',
  description: 'Answer a review of a holding',
  method: 'POST',

  async handle(request: RequestInstance) {
    const access = await editor(request, { verified: true })
    if (access instanceof Response)
      return access
    const page = `${access.page}#reviews`
    const reviewId = holdingId(request.getParam('id'))
    const outcome = reviewId ? await replyToReview(access.farmId, reviewId, request.get('reply')) : null
    if (!reviewId || !outcome)
      return refuse(request, page, 'gone')
    if (outcome.replied)
      await notifyReviewReply(reviewId)
    return answer(request, page, { ok: 'replied' })
  },
})

/** `POST /api/dashboard/profile/questions/{id}/answer`; `dismiss=1` puts the question aside instead. */
export const FarmQuestionAnswerAction = new Action({
  name: 'FarmQuestionAnswerAction',
  description: 'Answer what somebody asked a holding, or put it aside',
  method: 'POST',

  async handle(request: RequestInstance) {
    const access = await editor(request, { verified: true })
    if (access instanceof Response)
      return access
    const page = `${access.page}#questions`
    const questionId = holdingId(request.getParam('id'))
    const outcome = questionId ? await answerQuestion(access.farmId, questionId, request.get('dismiss') ? { dismiss: true } : { answer: request.get('answer') }) : 'gone'
    if (!questionId || outcome === 'gone')
      return refuse(request, page, 'gone')
    if (outcome === 'empty')
      return refuse(request, page, 'answer')
    audit(request, access, `farm_page.question_${outcome}`, `question:${questionId}`)
    if (outcome === 'answered')
      await notifyAnswer(questionId)
    return answer(request, page, { ok: outcome === 'dismissed' ? 'question_dismissed' : 'answered' })
  },
})

/** `POST /api/dashboard/profile/products`: a new product, or a change to the one `product_id` names. */
export const FarmProductSaveAction = new Action({
  name: 'FarmProductSaveAction',
  description: 'Add or change a product on a holding\'s public page',
  method: 'POST',

  async handle(request: RequestInstance) {
    const access = await editor(request)
    if (access instanceof Response)
      return access
    const page = `${access.page}#products`
    const named = request.get('product_id')
    const productId = named ? holdingId(named) : null
    if (named && !productId)
      return refuse(request, page, 'gone')
    const input = readProduct(key => request.get(key))
    if (!input.ok)
      return refuse(request, page, input.reason)
    const uploadedPhoto = await readRequestPhoto(request)
    if (uploadedPhoto.present && !uploadedPhoto.bytes)
      return refuse(request, page, 'photo')
    const saved = await saveProduct(access.farmId, productId, input.values, uploadedPhoto.bytes, { removePhoto: Boolean(request.get('remove_photo')) })
    if (!saved.ok)
      return refuse(request, page, saved.reason)
    audit(request, access, saved.isNew ? 'farm_page.product_added' : 'farm_page.product_saved', `product:${saved.id}`)
    return answer(request, page, { ok: saved.isNew ? 'product_added' : 'product_saved', status: saved.isNew ? 201 : 200, body: { id: saved.id } })
  },
})

/** `POST /api/dashboard/profile/products/{id}/remove` */
export const FarmProductRemoveAction = new Action({
  name: 'FarmProductRemoveAction',
  description: 'Take a product off a holding\'s public page',
  method: 'POST',

  async handle(request: RequestInstance) {
    const access = await editor(request)
    if (access instanceof Response)
      return access
    const page = `${access.page}#products`
    const productId = holdingId(request.getParam('id'))
    if (!productId || !await removeProduct(access.farmId, productId))
      return refuse(request, page, 'gone')
    audit(request, access, 'farm_page.product_removed', `product:${productId}`)
    return answer(request, page, { ok: 'product_removed' })
  },
})

/**
 * `POST /api/dashboard/profile/location`: `action=save` with a latitude and a
 * longitude, `find` to look up the saved address, or `remove`.
 */
export const FarmLocationAction = new Action({
  name: 'FarmLocationAction',
  description: 'Put a holding on the map, or take it off',
  method: 'POST',

  async handle(request: RequestInstance) {
    const access = await editor(request)
    if (access instanceof Response)
      return access
    const page = `${access.page}#map`
    const precision = request.get('precision') === 'exact' ? 'exact' as const : 'area' as const
    const action = request.get('action')
    if (action === 'remove') {
      if (!await setLocation(access.farmId, null, precision))
        return refuse(request, page, 'none')
      audit(request, access, 'farm_page.unlocated', `farm:${access.farmId}`)
      return answer(request, page, { ok: 'location_removed' })
    }
    if (action === 'find') {
      const farm = await profileOfFarm(access.farmId)
      if (!farm || farm.source === 'sample')
        return refuse(request, page, 'none')
      if (!farm.town && !farm.postalCode)
        return refuse(request, page, 'address_missing')
      const place = await findAddress(farm)
      if (!place || !await setLocation(access.farmId, place, precision))
        return refuse(request, page, 'address_unknown')
      audit(request, access, 'farm_page.located', precision)
      return answer(request, page, { ok: place.precise ? 'located' : 'located_town', body: { latitude: place.latitude, longitude: place.longitude, precise: place.precise } })
    }
    // Without a new place, only how exactly it is shown changes.
    const position = readPosition(request.get('latitude'), request.get('longitude')) ?? (request.get('latitude') ? null : await exactPosition(access.farmId))
    if (!position)
      return refuse(request, page, 'position')
    if (!await setLocation(access.farmId, position, precision))
      return refuse(request, page, 'none')
    audit(request, access, 'farm_page.located', precision)
    return answer(request, page, { ok: 'location_saved', body: { precision } })
  },
})
