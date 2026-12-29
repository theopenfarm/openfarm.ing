import assert from 'node:assert/strict'
import process from 'node:process'
import { database } from '@stacksjs/config'
import { db } from '@stacksjs/database'
import { injectGlobalAutoImports } from '@stacksjs/server'
import { nearbyFarms, publicProfile, readFarmSearch, searchFarms } from '../../app/Support/farms/profiles'
import { unbalancedTags } from '../support/html-balance'
import { renderPage } from '../support/render-page'

assert(process.env.DB_DATABASE_PATH, 'Private database path is required')
assert.equal(database.connections?.sqlite.database, process.env.DB_DATABASE_PATH, 'Private database admission')
await injectGlobalAutoImports()

const now = new Date()
async function farm(slug: string, values: Record<string, unknown> = {}): Promise<number> {
  const row = await db.insertInto('farm_profiles').values({ uuid: crypto.randomUUID(), slug, name: slug, status: 'published', source: 'staff', published_at: now.toISOString(), map_precision: 'exact', ...values } as never).returning(['id']).executeTakeFirst()
  return Number((row as { id: number }).id)
}
async function product(farmId: number, name: string, category: string, season: string, availability = 'available'): Promise<void> {
  await db.insertInto('farm_products').values({ farm_profile_id: farmId, uuid: crypto.randomUUID(), name, category, season, availability } as never).execute()
}

// 1. The closest farms come first, across a border between regions, and neither far, hidden nor unplaced ones.
const home = await farm('home', { latitude: 48, longitude: 11, region: 'Bayern' })
await farm('twenty', { latitude: 48.18, longitude: 11, region: 'Tirol' })
await farm('ten', { latitude: 48.09, longitude: 11, region: 'Bayern' })
await farm('far', { latitude: 50, longitude: 11, region: 'Bayern' })
await farm('gone', { latitude: 48.01, longitude: 11, status: 'hidden' })
await farm('nowhere', { region: 'Bayern' })
const near = await nearbyFarms((await publicProfile('home'))!)
assert.deepEqual(near.map(other => [other.slug, other.distanceKm]), [['ten', 10], ['twenty', 20]])
assert.deepEqual(await nearbyFarms((await publicProfile('nowhere'))!), [])

// 2. A farm that shows only its area is measured from that area, so moving inside it changes nothing.
const distances = new Set<number>()
const shy = await farm('shy', { latitude: 48.281, longitude: 11.001, map_precision: 'area' })
for (const latitude of [48.281, 48.289, 48.299]) {
  await db.updateTable('farm_profiles').set({ latitude } as never).where('id', '=', shy).execute()
  distances.add((await nearbyFarms((await publicProfile('home'))!)).find(other => other.slug === 'shy')!.distanceKm)
}
assert.equal(distances.size, 1)

const show = (slug: string, locale: 'en' | 'de' | 'nl' = 'en') => renderPage('farms/[slug]', { path: `farms/${slug}`, params: { slug }, locale })
const page = await show('home')
assert(page.includes('id="nearby-title"') && page.includes('href="/farms/ten"') && !page.includes('id="similar-title"'))
assert(!(await show('far')).includes('id="nearby-title"'))
for (const locale of ['en', 'de', 'nl'] as const)
  assert.deepEqual(unbalancedTags(await show('home', locale)), [], locale)

// 3. "Fresh this month" is about what is in season and there, not what is sold all year or sold out.
const july = new Date('2026-07-15T10:00:00Z')
await product(home, 'Cherries', 'fruit', '6,7')
await product(home, 'Eggs', 'eggs', '')
const berries = (await publicProfile('ten'))!.id
await product(berries, 'Berries', 'fruit', '7', 'out')
await product(berries, 'Cabbage', 'vegetables', '11,12')
const fresh = async (search: Parameters<typeof searchFarms>[0], when: Date) => (await searchFarms({ fresh: true, ...search }, when)).farms.map(found => found.slug)
assert.deepEqual(await fresh({}, july), ['home'])
assert.deepEqual(await fresh({ category: 'fruit' }, july), ['home'])
assert.deepEqual(await fresh({ category: 'eggs' }, july), [], 'the kind asked for is the one in season')
assert.deepEqual(await fresh({}, new Date('2026-11-15T10:00:00Z')), ['ten'])
assert.deepEqual(await fresh({}, new Date('2026-06-30T22:30:00Z')), ['home'])
assert.deepEqual(await fresh({}, new Date('2026-10-31T23:30:00Z')), ['ten'], 'the month is that of the farm, not of the server')
assert.equal(readFarmSearch(key => key === 'fresh' ? '1' : '').fresh, true)

const month = Number(new Intl.DateTimeFormat('en', { timeZone: 'Europe/Berlin', month: 'numeric' }).format(now))
await product(home, 'Now', 'vegetables', String(month))
const directory = await renderPage('farms', { query: 'fresh=1' })
assert(directory.includes('href="/farms/home"') && !directory.includes('href="/farms/far"'))
assert(directory.includes('name="fresh" value="1"'), 'a new search keeps it')
assert((await show('home')).includes('{t:farms.inSeasonNow}') || /In season now/.test(await show('home')))

console.log(JSON.stringify({ oracle: 'farm-discovery' }))
