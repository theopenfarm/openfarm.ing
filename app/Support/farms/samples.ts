import type { DemoFarmPage } from '../content/demo-farm-pages'
import type { SpecialDay } from './fields'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { db, sqliteWriteOptions } from '@stacksjs/database'
import { DEMO_FARM_PAGES } from '../content/demo-farm-pages'
import { inTransaction } from '../transaction'
import { farmClock } from './hours'
import { insertPhoto } from './photos'
import { freeSlug } from './profiles'

/**
 * Write the public pages of the demonstration farms that are there. The text
 * and the products are written again on every deploy, so an edit ships with it; pictures and
 * posts are added once. Returns how many pages are up.
 */
export async function publishSampleFarmPages(now = new Date()): Promise<number> {
  let pages = 0
  for (const page of DEMO_FARM_PAGES) {
    const photos = await Promise.all([{ ...page.cover, kind: 'cover' as const }, ...page.gallery.map(photo => ({ ...photo, kind: 'gallery' as const }))]
      .map(async photo => ({ ...photo, bytes: await Bun.file(join(process.cwd(), 'public/images/photos', photo.file)).bytes() })))
    if (await inTransaction(async () => publishPage(page, photos, now), sqliteWriteOptions()))
      pages++
  }
  return pages
}

async function publishPage(page: DemoFarmPage, photos: { kind: 'cover' | 'gallery', caption: string, bytes: Uint8Array }[], now: Date): Promise<boolean> {
  const farm = await db.selectFrom('farms').select(['id', 'hectares']).where('slug', '=', page.farmSlug).where('deleted_at', 'is', null).executeTakeFirst()
  if (!farm)
    return false
  const at = now.toISOString()
  const values = {
    name: page.name,
    tagline: page.tagline,
    about: page.about,
    founded_year: page.foundedYear,
    hectares: Number(farm.hectares) || null,
    region: page.region,
    town: page.town,
    practices: page.practices.join(','),
    offers: page.offers.join(','),
    products: page.products,
    amenities: page.amenities.join(','),
    latitude: page.position.latitude,
    longitude: page.position.longitude,
    map_precision: 'area' as const,
    opening_hours: page.hours ? JSON.stringify(page.hours) : '',
    special_days: page.yearlyBreak ? JSON.stringify([nextBreak(page.yearlyBreak, farmClock(now).date)]) : '',
    hours_note: page.hoursNote,
    status: 'published' as const,
    source: 'sample' as const,
    updated_at: at,
  }
  const existing = await db.selectFrom('farm_profiles').select(['id', 'source']).where('farm_id', '=', Number(farm.id)).executeTakeFirst()
  if (existing) {
    // Somebody already runs a page for this holding: it is no longer ours to write.
    if (existing.source !== 'sample')
      return false
    await db.updateTable('farm_profiles').set(values).where('id', '=', Number(existing.id)).execute()
    await writeCatalog(Number(existing.id), page, at)
    await writeEvent(Number(existing.id), page, now)
    return true
  }
  const taken = await db.selectFrom('farm_profiles').select(['id']).where('slug', '=', page.slug).executeTakeFirst()
  const row = await db.insertInto('farm_profiles').values({ ...values, uuid: randomUUID(), farm_id: Number(farm.id), slug: taken ? await freeSlug(page.name, page.town) : page.slug, published_at: at, created_at: at }).returning(['id']).executeTakeFirstOrThrow()
  const profileId = Number(row.id)
  await writeCatalog(profileId, page, at)
  await writeEvent(profileId, page, now)
  for (const photo of photos)
    await insertPhoto(profileId, photo.kind, photo.bytes, photo.caption, at)
  for (const post of page.posts) {
    const postedAt = new Date(now.getTime() - post.daysAgo * 86_400_000).toISOString()
    await db.insertInto('farm_posts').values({ uuid: randomUUID(), farm_profile_id: profileId, kind: post.kind, title: post.title, body: post.body, created_at: postedAt, updated_at: postedAt }).execute()
  }
  return true
}

/** The break that is on or comes next. It may run into the new year. */
export function nextBreak({ from, until, note }: NonNullable<DemoFarmPage['yearlyBreak']>, today: string): SpecialDay {
  const year = Number(today.slice(0, 4))
  const breaks = [year - 1, year, year + 1].map(first => ({ from: `${first}-${from}`, until: `${until < from ? first + 1 : first}-${until}`, hours: [], note }))
  return breaks.find(day => day.until >= today)!
}

/** The yearly event, moved to its next date once it is over. */
async function writeEvent(profileId: number, page: DemoFarmPage, now: Date): Promise<void> {
  const { event } = page
  if (!event)
    return
  const today = farmClock(now).date
  const year = Number(today.slice(0, 4))
  const happensOn = [year, year + 1].map(on => `${on}-${event.day}`).find(day => day >= today)!
  const at = now.toISOString()
  const values = { title: event.title, body: event.body, happens_on: happensOn, starts_at: event.startsAt, ends_at: event.endsAt, updated_at: at }
  const known = await db.selectFrom('farm_posts').select(['id']).where('farm_profile_id', '=', profileId).where('kind', '=', 'event').where('title', '=', event.title).executeTakeFirst()
  if (known)
    await db.updateTable('farm_posts').set(values).where('id', '=', Number(known.id)).execute()
  else
    await db.insertInto('farm_posts').values({ ...values, uuid: randomUUID(), farm_profile_id: profileId, kind: 'event', created_at: at }).execute()
}

/** Known by their names, so a product keeps its address from one deploy to the next. */
async function writeCatalog(profileId: number, page: DemoFarmPage, at: string): Promise<void> {
  const held = await db.selectFrom('farm_products').select(['id', 'name']).where('farm_profile_id', '=', profileId).execute()
  for (const product of page.catalog) {
    const known = held.find(row => row.name === product.name)
    if (known)
      await db.updateTable('farm_products').set({ ...product, updated_at: at } as never).where('id', '=', Number(known.id)).execute()
    else
      await db.insertInto('farm_products').values({ ...product, uuid: randomUUID(), farm_profile_id: profileId, created_at: at, updated_at: at } as never).execute()
  }
  const gone = held.filter(row => !page.catalog.some(product => product.name === row.name)).map(row => Number(row.id))
  if (gone.length > 0)
    await db.deleteFrom('farm_products').where('id', 'in', gone).execute()
}
