import { Action } from '@stacksjs/actions'
import { holdingId } from '../../Support/farmer-ownership'
import type { PhotoFile } from '../../Support/farms/photos'
import type { FarmPostRecord } from '../../Support/farms/profiles'
import { photoWidth } from '../../Support/farms/photo-sizes'
import { hiddenPhotoFile, photoFile } from '../../Support/farms/photos'
import { buildCalendar } from '../../Support/farms/calendar'
import { publicFarmJson, publicFarmPage, publicProfile, readFarmSearch, searchFarms, upcomingEvents } from '../../Support/farms/profiles'
import { holdingsOf, PRIVATE_JSON, slugParam, visitorOf } from '../../Support/farms/request'
import { readReviewQuery } from '../../Support/farms/reviews'
import { sharePicture } from '../../Support/farms/share-picture'
import { buildFarmPostsAtomXml, farmQrSvg } from '../../Support/farms/sharing'
import { isStaff } from '../../Support/staff-access'

const PUBLIC = 'public, max-age=60, stale-while-revalidate=300'
const notFound = () => Response.json({ ok: false, message: 'Farm not found.' }, { status: 404, headers: PRIVATE_JSON })

/** `GET /api/farm-profiles` */
export const FarmDirectoryAction = new Action({
  name: 'FarmDirectoryAction',
  description: 'Search the public farm directory',
  method: 'GET',

  async handle(request: RequestInstance) {
    const { farms, total, page, pages } = await searchFarms(readFarmSearch(key => request.get(key)))
    return Response.json({ ok: true, total, page, pages, farms: farms.map(publicFarmJson) }, { headers: { 'Cache-Control': PUBLIC } })
  },
})

/** `GET /api/farm-profiles/{slug}` */
export const FarmProfileShowAction = new Action({
  name: 'FarmProfileShowAction',
  description: 'Get one farm\'s public page with its photos, posts and reviews',
  method: 'GET',

  async handle(request: RequestInstance) {
    const farm = await publicFarmPage(slugParam(request), readReviewQuery(key => request.get(key)))
    if (!farm)
      return notFound()
    const { gallery, posts, events, reviews, catalog, questions, visitorPhotos, ...card } = farm
    const photo = (id: number) => `/api/farm-profiles/${farm.slug}/photos/${id}`
    const postJson = (post: FarmPostRecord) => ({ id: post.id, kind: post.kind, title: post.title, body: post.body, happensOn: post.happensOn || null, startsAt: post.startsAt || null, endsAt: post.endsAt || null, photo: post.photoId ? photo(post.photoId) : null, createdAt: post.createdAt })
    return Response.json({
      ok: true,
      farm: {
        ...publicFarmJson(card),
        gallery: gallery.map(ref => ({ url: photo(ref.id), caption: ref.caption })),
        posts: posts.map(postJson),
        events: events.map(postJson),
        questions,
        visitorPhotos: visitorPhotos.map(ref => ({ url: photo(ref.id), person: ref.person })),
        catalog: catalog.map(product => ({ id: product.id, name: product.name, category: product.category, description: product.description, priceCents: product.priceCents, unit: product.unit, season: product.season, availability: product.availability, photo: product.photo ? photo(product.photo.id) : null, rating: product.rating, reviewCount: product.reviewCount })),
        ratings: reviews.breakdown,
        reviewsTotal: reviews.total,
        reviewsPage: reviews.page,
        reviewsPages: reviews.pages,
        reviews: reviews.reviews.map(review => ({ id: review.id, person: review.person, rating: review.rating, body: review.body, product: review.product ? { id: review.product.id, name: review.product.name } : null, photos: review.photos.map(ref => photo(ref.id)), helpful: review.helpful, adopter: review.adopter, reply: review.reply || null, createdAt: review.createdAt })),
      },
    }, { headers: { 'Cache-Control': PUBLIC } })
  },
})

/** `GET /api/farm-profiles/{slug}/updates.xml` */
export const FarmUpdatesAtomAction = new Action({
  name: 'FarmUpdatesAtomAction',
  description: 'Serve an RFC 4287 Atom 1.0 feed of what a farm posted',
  method: 'GET',

  async handle(request: RequestInstance) {
    const xml = await buildFarmPostsAtomXml(slugParam(request))
    return xml
      ? new Response(xml, { headers: { 'Cache-Control': 'public, max-age=300, stale-while-revalidate=600', 'Content-Type': 'application/atom+xml; charset=utf-8' } })
      : notFound()
  },
})

/** `GET /api/farm-profiles/{slug}/events.ics`; `post` picks one event. */
export const FarmCalendarAction = new Action({
  name: 'FarmCalendarAction',
  description: 'Serve a farm\'s coming events as an iCalendar file',
  method: 'GET',

  async handle(request: RequestInstance) {
    const farm = await publicProfile(slugParam(request))
    if (!farm)
      return notFound()
    const named = request.get('post')
    const postId = named ? holdingId(named) : null
    const events = (await upcomingEvents([farm.id], 50)).filter(event => !named || event.id === postId)
    if (named && events.length === 0)
      return notFound()
    return new Response(buildCalendar(farm, events), { headers: { 'Cache-Control': 'public, max-age=300', 'Content-Type': 'text/calendar; charset=utf-8', 'Content-Disposition': `inline; filename="${farm.slug}.ics"`, 'X-Content-Type-Options': 'nosniff' } })
  },
})

/** `GET /api/farm-profiles/{slug}/share.jpg` */
export const FarmSharePictureAction = new Action({
  name: 'FarmSharePictureAction',
  description: 'Serve the picture shown with a link to a farm\'s page',
  method: 'GET',

  async handle(request: RequestInstance) {
    const picture = await sharePicture(slugParam(request))
    return picture
      ? new Response(picture, { headers: { 'Cache-Control': 'public, max-age=3600', 'Content-Type': 'image/jpeg', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': 'default-src \'none\'; sandbox' } })
      : notFound()
  },
})

/** `GET /api/farm-profiles/{slug}/qr.svg` */
export const FarmQrCodeAction = new Action({
  name: 'FarmQrCodeAction',
  description: 'Draw the address of a farm\'s page as a QR code',
  method: 'GET',

  async handle(request: RequestInstance) {
    const farm = await publicProfile(slugParam(request))
    return farm
      ? new Response(farmQrSvg(farm.slug), { headers: { 'Cache-Control': 'public, max-age=86400', 'Content-Type': 'image/svg+xml; charset=utf-8', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': 'default-src \'none\'; sandbox' } })
      : notFound()
  },
})

/**
 * `GET /api/farm-profiles/{slug}/photos/{id}`
 *
 * A picture of a published page is everybody's to see. One of a page that is
 * not online, or that was taken down, only the farm and staff see.
 */
export const FarmPhotoShowAction = new Action({
  name: 'FarmPhotoShowAction',
  description: 'Serve a picture from a farm\'s page',
  method: 'GET',

  async handle(request: RequestInstance) {
    const slug = slugParam(request)
    const photoId = holdingId(request.getParam('id'))
    if (!photoId)
      return notFound()
    const width = photoWidth(request.get('width'))
    const image = (photo: PhotoFile, cache: string) => new Response(photo.bytes, {
      headers: { 'Cache-Control': cache, 'Content-Type': photo.type, 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': 'default-src \'none\'; sandbox' },
    })
    const profile = await publicProfile(slug)
    const shown = profile ? await photoFile(profile.id, photoId, width) : null
    // A new picture gets a new address, so browsers may keep this one. An hour, so one that is taken down goes soon.
    if (shown)
      return image(shown, 'public, max-age=3600')

    const person = await visitorOf(request)
    if (!person?.id)
      return notFound()
    const photo = await hiddenPhotoFile(slug, photoId, width, await isStaff(person.id) ? null : (await holdingsOf(person)).runs)
    return photo ? image(photo, 'private, no-store') : notFound()
  },
})
