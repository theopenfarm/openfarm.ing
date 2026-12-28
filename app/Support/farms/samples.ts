import type { DemoFarmPage } from '../content/demo-farm-pages'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { db, sqliteWriteOptions } from '@stacksjs/database'
import { DEMO_FARM_PAGES } from '../content/demo-farm-pages'
import { inTransaction } from '../transaction'
import { insertPhoto } from './photos'
import { freeSlug } from './profiles'

/**
 * Write the public pages of the demonstration farms that are there. The text
 * is written again on every deploy, so an edit ships with it; pictures and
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
    opening_hours: page.hours ? JSON.stringify(page.hours) : '',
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
    return true
  }
  const taken = await db.selectFrom('farm_profiles').select(['id']).where('slug', '=', page.slug).executeTakeFirst()
  const row = await db.insertInto('farm_profiles').values({ ...values, uuid: randomUUID(), farm_id: Number(farm.id), slug: taken ? await freeSlug(page.name, page.town) : page.slug, published_at: at, created_at: at }).returning(['id']).executeTakeFirstOrThrow()
  const profileId = Number(row.id)
  for (const photo of photos)
    await insertPhoto(profileId, photo.kind, photo.bytes, photo.caption, at)
  for (const post of page.posts) {
    const postedAt = new Date(now.getTime() - post.daysAgo * 86_400_000).toISOString()
    await db.insertInto('farm_posts').values({ uuid: randomUUID(), farm_profile_id: profileId, kind: post.kind, title: post.title, body: post.body, created_at: postedAt, updated_at: postedAt }).execute()
  }
  return true
}
