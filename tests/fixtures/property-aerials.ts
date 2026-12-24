import assert from 'node:assert/strict'
import { Buffer } from 'node:buffer'
import { assignRole, createRole } from '@stacksjs/auth/rbac'
import { database } from '@stacksjs/config'
import { db } from '@stacksjs/database'
import { mail } from '@stacksjs/email'
import { injectGlobalAutoImports } from '@stacksjs/server'
import { boxOf, groundOf } from '../../app/Support/aerial/ground'
import { photoUnder, refreshAerials } from '../../app/Support/aerial/photos'
import { propertyFromAbove } from '../../app/Support/aerial/property'
import { PHOTO_HEIGHT, PHOTO_WIDTH } from '../../app/Support/aerial/sources'
import { DEMO_GROUND } from '../../app/Support/content/demo-ground'
import { addLivestockHolding, addSampleRecordings, layOutDemonstrationFields } from '../../app/Support/demo-holdings'
import { parseGates } from '../../app/Support/herding/moves/inputs'
import { grantFarmTeamAccess } from '../../app/Support/team/access'
import { read, visitor } from '../support/console-visitor'
import { unbalancedTags } from '../support/html-balance'
import { renderPage } from '../support/render-page'

const privateDatabase = process.env.DB_DATABASE_PATH
assert(privateDatabase, 'Private database path is required')
assert.equal(database.connections?.sqlite.database, privateDatabase, 'Private database admission')
await injectGlobalAutoImports()
mail.fake()

async function insert(table: string, values: Record<string, unknown>): Promise<number> {
  const row = await db.insertInto(table as 'farms').values(values as never).returning(['id']).executeTakeFirst()
  return Number(row!.id)
}
/** A 300 by 200 m rectangle in Bavaria, `east` metres along. */
const at = (east: number, north: number) => [11 + east / 73_700, 48.5 + north / 111_195]
const outline = (east: number) => JSON.stringify({ ring: [at(east, 0), at(east + 300, 0), at(east + 300, 200), at(east, 200)], holes: [], bbox: [...at(east, 0), ...at(east + 300, 200)] })
const field = (farm: number, name: string, values: Record<string, unknown>) => insert('fields', { farm_id: farm, name, slug: name.toLowerCase(), crop: 'wheat', hectares: 6, status: 'active', ...values })

const [owner, neighbour, eastOnly, staff] = [await visitor('aerial-owner@example.test'), await visitor('aerial-neighbour@example.test'), await visitor('aerial-east@example.test'), await visitor('aerial-staff@example.test')]
await createRole('admin')
await assignRole(staff.id, 'admin')
const farm = await insert('farms', { user_id: owner.id, name: 'Hof <Eins>', slug: 'hof-eins', hectares: 18 })
const other = await insert('farms', { user_id: neighbour.id, name: 'Hof Zwei', slug: 'hof-zwei', hectares: 12 })
const west = await field(farm, 'West', { world_geometry: outline(0) })
const east = await field(farm, 'Ost', { world_geometry: outline(400) })
await db.updateTable('fields').set({ gates: JSON.stringify([{ to_field_id: east, x: 1, y: 0.5 }]) } as never).where('id', '=', west).execute()
const far = await field(farm, 'Fern', { world_geometry: outline(20_000) })
await field(farm, 'Archiviert', { world_geometry: outline(60_000), status: 'archived' })
await field(farm, 'Ohne Lage', {})
const finding = await insert('detections', { farm_id: farm, field_id: east, kind: 'weed', label: 'Thistle', severity: 'high', status: 'open', x: 0.5, y: 0.5 })
await insert('detections', { farm_id: farm, field_id: east, kind: 'weed', label: 'Gone', severity: 'high', status: 'treated', x: 0.5, y: 0.5 })

// Pictures with something on them, and an empty sheet.
const pixels = new Uint8Array(await Bun.file('public/images/photos/pasture.webp').arrayBuffer().catch(async () => (await Bun.file((await Array.fromAsync(new Bun.Glob('public/images/photos/*.{webp,jpg}').scan()))[0]!).arrayBuffer())))
const ground = new Uint8Array(await new Bun.Image(pixels).resize(640, 480).jpeg({ quality: 80 }).bytes())
const blank = new Uint8Array(await new Bun.Image(new Uint8Array(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=', 'base64'))).resize(640, 480).jpeg({ quality: 80 }).bytes())
const asked: string[] = []
const picture = (bytes: Uint8Array) => new Response(new Uint8Array(bytes), { headers: { 'Content-Type': 'image/jpeg' } })
const answers = (choose: (url: string) => Response) => async (url: string) => {
  asked.push(url)
  return choose(url)
}
const now = new Date('2026-06-01T08:00:00.000Z')
const later = (hours: number) => new Date(now.getTime() + hours * 3_600_000)

// 1. Fields close together share a photo, a distant one gets its own, and only the rectangle is sent.
const parts = await groundOf(farm)
assert.deepEqual(parts.map(part => part.fields.map(item => item.id)), [[west, east], [far]])
assert.deepEqual(await refreshAerials({ now, get: answers(() => { throw new Error('down') }) }), { fetched: 0, missing: 0, failed: 2, dropped: 0 })
assert(asked.length > 0 && asked.every(url => !/hof|eins|aerial-owner/i.test(url)), 'nothing but the ground is asked for')
assert.deepEqual(await refreshAerials({ now: later(0.5), get: answers(() => picture(ground)) }), { fetched: 0, missing: 0, failed: 0, dropped: 0 }, 'a failure is not repeated at once')
assert.deepEqual(await refreshAerials({ now: later(1), get: answers(() => picture(blank)) }), { fetched: 0, missing: 2, failed: 0, dropped: 0 }, 'an empty sheet is no photo')
assert.equal((await propertyFromAbove(farm, { fields: null, detections: null, herds: true }))[0]!.pending, false)
assert.deepEqual(await refreshAerials({ now: later(24 * 31), get: answers(url => picture(url.includes('bayern') ? ground : blank)) }), { fetched: 2, missing: 0, failed: 0, dropped: 0 })
const stored = await db.unsafe<{ id: number, part: string, source: string }>('SELECT id, part, source FROM farm_aerials WHERE farm_id = ? ORDER BY id', [farm])
assert.deepEqual(stored.map(row => row.source), ['de-by', 'de-by'], 'the authority with something to show wins')
assert.deepEqual(await refreshAerials({ now: later(24 * 60), get: answers(() => { throw new Error('not needed') }) }), { fetched: 0, missing: 0, failed: 0, dropped: 0 })
// A year on it is renewed, and kept while nobody answers.
assert.equal((await refreshAerials({ now: later(24 * 400), get: answers(() => { throw new Error('down') }) })).failed, 2)
assert.equal((await db.unsafe('SELECT id FROM farm_aerials WHERE farm_id = ? AND outcome = \'picture\'', [farm])).length, 2)

// 2. Outlines, labels, gates and findings lie where they are on the ground.
const near = stored.find(row => row.part === parts[0]!.key)!
const distant = stored.find(row => row.part === parts[1]!.key)!
const [marked] = await propertyFromAbove(farm, { fields: null, detections: null, herds: true })
assert.deepEqual(marked!.fields.map(item => [item.number, item.name]), [[1, 'West'], [2, 'Ost']])
const [boxWest, , boxEast, boxNorth] = boxOf(near.part)!
const corner = [(at(0, 200)[0]! - boxWest) / (boxEast - boxWest) * PHOTO_WIDTH, (boxNorth - at(0, 200)[1]!) / (boxNorth - boxOf(near.part)![1]) * PHOTO_HEIGHT]
const drawn = [...marked!.fields[0]!.path.matchAll(/[ML](\S+) ([^LZ]+)/g)].map(match => [Number(match[1]), Number(match[2])])
assert(drawn.some(([x, y]) => Math.hypot(x! - corner[0]!, y! - corner[1]!) < 1), 'the north-west corner is where it belongs')
assert.deepEqual(marked!.findings.map(item => item.id), [finding], 'a settled finding is not drawn')
assert(marked!.findings[0]!.x > marked!.gates[0]!.x)
assert.equal((await photoUnder(farm, [at(20_100, 100) as [number, number]]))?.id, distant.id, 'a map gets the photo of its own ground')
assert.equal(await photoUnder(farm, [[2, 50]]), null)

// 3. Only people who may see the fields get the photo.
const photo = `/api/aerials/${near.id}`
await grantFarmTeamAccess({ invitedByUserId: owner.id, farmId: farm, displayName: 'Far', email: eastOnly.email, role: 'agronomist', fieldIds: [far] })
assert.equal((await read(`${photo}?farm=${farm}`)).status, 401)
assert.equal((await read(`${photo}?farm=${other}`, neighbour.token)).status, 404)
assert([403, 404].includes((await read(`${photo}?farm=${farm}`, neighbour.token)).status))
assert.equal((await read(`${photo}?farm=${farm}`, eastOnly.token)).status, 404, 'a photo without a field of theirs')
assert.equal((await read(`/api/aerials/${distant.id}?farm=${farm}`, eastOnly.token)).status, 200)
const full = await read(`${photo}?farm=${farm}`, owner.token)
assert.deepEqual([full.status, full.headers.get('content-type')], [200, 'image/jpeg'])
assert.match(full.headers.get('cache-control')!, /^private/)
const small = await read(`${photo}?farm=${farm}&size=small`, owner.token)
assert.equal((await new Bun.Image(new Uint8Array(await small.arrayBuffer())).metadata()).width, 360)
const saved = await read(`${photo}/marked?farm=${farm}`, owner.token)
const file = await saved.text()
assert.match(saved.headers.get('content-disposition')!, /^attachment; filename="hof-eins\.svg"$/i)
for (const part of ['Hof &#60;Eins', 'West', 'data:image/jpeg;base64,', 'Bayerische Vermessungsverwaltung'])
  assert(file.includes(part), `the saved file has ${part}`)
assert(!file.includes('<Eins'))
assert(!/<script|javascript:/i.test(file))

// 4. The pages show it, with its credit.
for (const page of ['dashboard', 'dashboard/fields'] as const) {
  const html = await renderPage(page, { token: owner.token, query: `farm=${farm}` })
  assert.deepEqual(unbalancedTags(html), [], page)
  assert(html.includes(`${photo}?farm=${farm}`) && html.includes('Bayerische Vermessungsverwaltung') && html.includes('creativecommons.org/licenses/by/4.0'), page)
  assert(!html.includes('{t:aerial.demo}'), page)
  assert.equal(html.includes(`/api/aerials/${distant.id}?`), page === 'dashboard/fields', 'the overview shows one photo, the fields page all')
}
const portfolio = await renderPage('dashboard/portfolio', { token: owner.token })
assert(portfolio.includes(`${photo}?farm=${farm}`) && portfolio.includes('size=small'))
const limited = await renderPage('dashboard/fields', { token: eastOnly.token, query: `farm=${farm}` })
assert(limited.includes('Fern') && !limited.includes(`${photo}?`) && !limited.includes('>West<'))
const none = await renderPage('dashboard', { token: neighbour.token, query: `farm=${other}` })
assert(none.includes(`/dashboard/fields?farm=${other}#import`), 'a holding without a field on the map is told how to add one')

// 5. A moved outline gets a photo of its new ground.
await db.updateTable('fields').set({ world_geometry: outline(30_000) } as never).where('id', '=', far).execute()
assert.deepEqual(await refreshAerials({ now: later(24 * 60), get: answers(() => picture(ground)) }), { fetched: 1, missing: 0, failed: 0, dropped: 1 })

// 6. Demonstration holdings are laid out on their ground once; nobody else's field moves.
const [name, places] = Object.entries(DEMO_GROUND)[0]!
const sample = await insert('farms', { name, slug: 'sample-holding', hectares: 39 })
for (const [index, fieldName] of Object.keys(places as object).entries())
  await insert('fields', { farm_id: sample, name: fieldName, slug: `sample-${index}`, crop: 'oats', hectares: 100, status: 'active', latitude: 48 + index, longitude: 8 + index, boundary: '[[0.1,0.1],[0.9,0.1],[0.9,0.9],[0.1,0.9]]' })
await addLivestockHolding()
const untouched = await db.unsafe('SELECT id, latitude, longitude, hectares, world_geometry FROM fields WHERE farm_id IN (?, ?) ORDER BY id', [farm, other])
assert.equal(await layOutDemonstrationFields(), Object.keys(places as object).length)
assert.equal(await layOutDemonstrationFields(), 0, 'once')
assert.deepEqual(await db.unsafe('SELECT id, latitude, longitude, hectares, world_geometry FROM fields WHERE farm_id IN (?, ?) ORDER BY id', [farm, other]), untouched)
assert.equal((await groundOf(sample)).length, 1, 'its fields lie together')
const paddocks = await db.unsafe<{ gates: string }>('SELECT gates FROM fields WHERE farm_id NOT IN (?, ?, ?)', [farm, other, sample])
assert.equal(paddocks.length, 4)
assert(paddocks.flatMap(row => parseGates(row.gates)).length >= 3, 'the paddocks are joined by gates')
await addSampleRecordings()
const demoPage = await renderPage('dashboard', { token: staff.token, query: `farm=${sample}` })
for (const part of ['{t:aerial.demo}', 'aerial-edge', 'aerial-list'])
  assert(demoPage.includes(part), `the demonstration holding has ${part}`)

console.log(JSON.stringify({ oracle: 'property-aerials' }))
