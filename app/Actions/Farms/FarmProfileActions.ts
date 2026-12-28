import { Action } from '@stacksjs/actions'
import { holdingId } from '../../Support/farmer-ownership'
import { addPost, readPost, removePost, replyToReview } from '../../Support/farms/community'
import { isProfileSection, readProfileSection } from '../../Support/farms/fields'
import { notifyReviewReply, queuePostNotices } from '../../Support/farms/notifications'
import { addPhoto, changePhoto } from '../../Support/farms/photos'
import { saveProfile, setPublished, startProfile } from '../../Support/farms/profiles'
import { answer, personPosting, PRIVATE_JSON } from '../../Support/farms/request'
import { readPhoto } from '../../Support/finding-photos'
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
  incomplete: { status: 409, message: 'Write what your farm is about and where it is before you publish.' },
  hidden: { status: 403, message: 'This page was taken offline by our team.' },
  photo: { status: 422, message: 'Provide the photo as a base64url-encoded JPEG of at most 750 KB.' },
  gallery_full: { status: 409, message: 'The gallery is full. Remove a photo first.' },
  photo_full: { status: 409, message: 'There is no room for more photos in posts. Remove an older post first.' },
  post: { status: 422, message: 'Give the post a title and a text, and an event its day.' },
  too_many: { status: 429, message: 'That is enough posts for today.' },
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
    const photo = readPhoto(request.get('photo'))
    if (!photo)
      return refuse(request, page, 'photo')
    const added = await addPhoto(access.farmId, kind, photo, request.get('caption'))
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
    const sent = request.get('photo')
    const photo = sent ? readPhoto(sent) : null
    if (sent && !photo)
      return refuse(request, page, 'photo')
    const added = await addPost(access.farmId, Number(access.person.id), post, photo, request.get('caption'))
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
