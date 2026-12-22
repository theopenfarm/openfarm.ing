import assert from 'node:assert/strict'
import { Buffer } from 'node:buffer'
import process from 'node:process'
import { database } from '@stacksjs/config'
import { db } from '@stacksjs/database'
import { mail } from '@stacksjs/email'
import { injectGlobalAutoImports } from '@stacksjs/server'
import { MAX_EVIDENCE_BYTES } from '../../app/Support/security/evidence-sanitizer'
import { grantFarmTeamAccess } from '../../app/Support/team/access'
import { holding, read, submit, visitor } from '../support/console-visitor'
import { renderPage } from '../support/render-page'

const privateDatabase = process.env.DB_DATABASE_PATH
assert(privateDatabase, 'Private database path is required')
assert.equal(database.connections?.sqlite.database, privateDatabase, 'Private database admission')
mail.fake()
await injectGlobalAutoImports()

const PATH = '/api/dashboard/detections'
const owner = await visitor('owner@example.test')
const neighbour = await visitor('neighbour@example.test')
const helper = await visitor('helper@example.test')
const farm = await holding(owner, 'Hillside', [{ name: 'Top Ten', hectares: 12 }, { name: 'Kept back', hectares: 5 }])
const theirs = await holding(neighbour, 'Next Door', [{ name: 'Long Acre', hectares: 9 }])
assert(grantFarmTeamAccess({ farmId: farm.id, email: helper.email, displayName: 'Helper', role: 'agronomist', fieldIds: [farm.fields[0]!], invitedByUserId: owner.id }).ok)

/** A JPEG with the camera's notes in it, and `padding` bytes of picture. */
function jpeg(padding = 32): Buffer {
  const notes = Buffer.from('Exif\0\0GPS 52.61 10.07')
  return Buffer.concat([
    Buffer.from([0xFF, 0xD8, 0xFF, 0xE1, 0, notes.length + 2]),
    notes,
    Buffer.from([0xFF, 0xDA, 0, 2]),
    Buffer.alloc(padding, 0x11),
    Buffer.from([0xFF, 0xD9]),
  ])
}

const finding = { farm_id: farm.id, field_id: farm.fields[0]!, kind: 'disease', severity: 'high', label: 'Yellow  rust by the gate' }
const count = async () => Number((await db.selectFrom('detections').select(['id']).execute()).length)

// With a photo and a position, the way the form sends them.
const added = await submit(PATH, { ...finding, latitude: '52,61', longitude: '10.07', photo: jpeg().toString('base64url') }, { token: owner.token })
assert.equal(added.status, 303)
assert.match(String(added.headers.get('location')), /\/dashboard\/detections\?ok=added/)
const row = await db.selectFrom('detections').selectAll().executeTakeFirst() as Record<string, unknown>
assert.equal(row.mission_id, null, 'no flight found it')
assert.equal(row.label, 'Yellow rust by the gate')
assert.deepEqual([row.latitude, row.longitude, row.status, Number(row.farm_id)], [52.61, 10.07, 'open', farm.id])
const id = Number(row.id)

// The photo comes back without the camera's notes, and only to people who may see the field.
const photo = await read(`${PATH}/${id}/photo`, owner.token)
assert.equal(photo.status, 200)
assert.equal(photo.headers.get('content-type'), 'image/jpeg')
assert.match(String(photo.headers.get('cache-control')), /no-store/)
const bytes = Buffer.from(await photo.arrayBuffer())
assert.deepEqual([bytes[0], bytes[1]], [0xFF, 0xD8])
assert(!bytes.includes('GPS'), 'the place the camera noted is gone')
assert.equal((await read(`${PATH}/${id}/photo`, helper.token)).status, 200, 'a helper on that field sees it')
assert.equal((await read(`${PATH}/${id}/photo`, neighbour.token)).status, 404)
assert.equal((await read(`${PATH}/${id}/photo`)).status, 401)

// What cannot be stored is refused, and nothing is stored.
for (const [wrong, reason] of [
  [{ label: 'x' }, 'invalid'],
  [{ kind: 'intruder' }, 'invalid'],
  [{ severity: 'dire' }, 'invalid'],
  [{ latitude: '52.61' }, 'position'],
  [{ latitude: '95', longitude: '10' }, 'position'],
  [{ field_id: theirs.fields[0]! }, 'field'],
  [{ photo: Buffer.from('<svg onload=alert(1)>').toString('base64url') }, 'photo'],
  [{ photo: jpeg(MAX_EVIDENCE_BYTES).toString('base64url') }, 'photo'],
] as const) {
  const refused = await submit(PATH, { ...finding, ...wrong } as Record<string, string | number>, { token: owner.token })
  assert.match(String(refused.headers.get('location')), new RegExp(`[?&]e=${reason}(?:&|$)`), `${JSON.stringify(wrong).slice(0, 60)} is refused as ${reason}`)
}
assert.equal((await submit(PATH, { ...finding, field_id: farm.fields[1]! }, { token: helper.token, json: true })).status, 404, 'a helper adds nothing on a field outside the grant')
assert.equal(await count(), 1)

// No photo is fine too, and a flight-less finding shows on the page and can be closed.
const plain = await submit(PATH, { ...finding, field_id: farm.fields[1]!, label: 'Fence down' , kind: 'fence', photo: '' }, { token: owner.token, json: true })
assert.equal(plain.status, 201)
const plainId = Number((await plain.json()).id)
assert.equal((await read(`${PATH}/${plainId}/photo`, helper.token)).status, 404, 'a field outside the grant')
const page = await renderPage('dashboard/detections', { token: owner.token, query: `farm=${farm.id}` })
assert(page.includes('Fence down') && page.includes('Yellow rust by the gate'))
assert.equal(page.split('{t:detections.byHand}').length - 1, 2, 'both say a person added them')
assert(page.includes(`src="${PATH}/${id}/photo"`) && !page.includes(`src="${PATH}/${plainId}/photo"`), 'only the one with a photo shows one')
const refusedPage = await renderPage('dashboard/detections', { token: owner.token, query: `farm=${farm.id}&e=photo` })
assert.match(refusedPage, /data-form-notice[^>]*>\{t:detections\.errPhoto\}/)
assert.equal((await submit('/api/dashboard/detection', { farm_id: farm.id, detection_id: plainId, intent: 'treated' }, { token: owner.token })).status, 303)
assert.equal((await db.selectFrom('detections').select(['status']).where('id', '=', plainId).executeTakeFirst())?.status, 'treated')

// The photo goes, the finding stays.
assert.equal((await submit(`${PATH}/${id}/photo/remove`, { farm_id: theirs.id }, { token: neighbour.token, json: true })).status, 404)
assert.equal((await submit(`${PATH}/${id}/photo/remove`, { farm_id: farm.id }, { token: owner.token, json: true })).status, 200)
assert.equal((await read(`${PATH}/${id}/photo`, owner.token)).status, 404)
assert.equal(await count(), 2)

console.log(JSON.stringify({ oracle: 'hand-findings' }))
