import assert from 'node:assert/strict'
import process from 'node:process'
import { database } from '@stacksjs/config'
import { db } from '@stacksjs/database'
import { mail } from '@stacksjs/email'
import { injectGlobalAutoImports } from '@stacksjs/server'
import { grantFarmTeamAccess } from '../../app/Support/team/access'
import { holding, submit, visitor } from '../support/console-visitor'
import { unbalancedTags } from '../support/html-balance'
import { renderPage } from '../support/render-page'

const privateDatabase = process.env.DB_DATABASE_PATH
assert(privateDatabase, 'Private database path is required')
assert.equal(database.connections?.sqlite.database, privateDatabase, 'Private database admission')
mail.fake()
await injectGlobalAutoImports()

const owner = await visitor('owner@example.test')
const farm = await holding(owner, 'Hillside', [{ name: 'Top Ten', hectares: 12.5 }, { name: 'Low Meadow', hectares: 7 }])
const [top, low] = farm.fields as [number, number]
async function find(field: number, kind: string, severity: string, count: number, status = 'open') {
  for (let i = 0; i < count; i++)
    await db.insertInto('detections').values({ field_id: field, farm_id: farm.id, kind, label: `${kind} ${severity} ${i}`, severity, status } as any).execute()
}
await find(top, 'weed', 'low', 270)
await find(low, 'weed', 'high', 3)
await find(low, 'disease', 'high', 2)
await find(low, 'disease', 'high', 1, 'treated')

const PAGE = 'dashboard/detections'
const show = (query: string, token = owner.token) => renderPage(PAGE, { token, query: `farm=${farm.id}${query}` })
const openIds = (html: string) => html.split('<form').filter(part => part.includes('value="treated"')).flatMap(part => part.match(/name="detection_id" value="(\d+)"/)?.[1] ?? []).map(Number)
/** The hidden values of the form that treats one finding. */
function treatForm(html: string, id: number): Record<string, string> {
  const form = html.split('<form').find(part => part.includes('value="treated"') && part.includes(`name="detection_id" value="${id}"`))
  assert(form, `finding ${id} can be treated`)
  return Object.fromEntries([...form.matchAll(/type="hidden" name="([^"]+)" value="([^"]*)"/g)].map(match => [match[1]!, match[2]!.replaceAll('&amp;', '&')]))
}

// Narrowed by field, kind and severity, on both lists.
const all = openIds(await show(''))
assert.equal(all.length, 50)
const sick = await show(`&field=${low}&kind=disease&severity=high`)
assert.deepEqual(unbalancedTags(sick), [])
assert.equal(openIds(sick).length, 2)
assert.equal((sick.match(/value="reopen"/g) ?? []).length, 1)
assert(new RegExp(`<option value="${low}"[^>]*selected`).test(sick) && /<option value="disease"[^>]*selected/.test(sick), 'the filter shows what it is set to')
assert(sick.includes('{t:detections.filterClear}'))
assert((await show(`&field=${top}&kind=disease`)).includes('{t:detections.noneMatch}'), 'an empty filter result is not "all dealt with"')
assert.equal(openIds(await show('&severity=%27%20OR%201%3D1&kind=x%27--')).length, 50, 'an unknown value filters nothing')

// Treating one on page two of a filtered list comes back to page two, at the next finding.
const second = await show(`&field=${top}&open_page=2`)
const ids = openIds(second)
assert.equal(ids.length, 50)
const sent = await submit('/api/dashboard/detection', { ...treatForm(second, ids[4]!), intent: 'treated' }, { token: owner.token })
assert.equal(sent.status, 303)
const back = new URL(sent.headers.get('Location')!, 'http://localhost')
assert.equal(back.pathname, '/dashboard/detections')
assert.deepEqual([back.searchParams.get('ok'), back.searchParams.get('field'), back.searchParams.get('open_page'), back.searchParams.get('farm')], ['treated', String(top), '2', String(farm.id)])
assert.equal(back.hash, `#detection-${ids[5]}-name`)
assert((await show(`&field=${top}&open_page=2`)).includes(`id="detection-${ids[5]}-name"`), 'the finding it goes to is on that page')

// Nothing but a place on this page can be put in the address that way.
const odd = await submit('/api/dashboard/detection', { farm_id: farm.id, detection_id: ids[6]!, intent: 'treated', list: 'ok=added&e=x&field=1e3&next=//evil.example', then: '"><script>' }, { token: owner.token })
assert.equal(odd.headers.get('Location'), `/dashboard/detections?ok=treated&farm=${farm.id}`)

// "All" under a filter closes what the filter shows, and nothing else.
const bulk = sick.split('<form').find(part => part.includes('all_open_through'))!
const fields = Object.fromEntries([...bulk.matchAll(/type="hidden" name="([^"]+)" value="([^"]*)"/g)].map(match => [match[1]!, match[2]!.replaceAll('&amp;', '&')]))
const closed = await submit('/api/dashboard/detections/bulk', { ...fields, intent: 'treated' }, { token: owner.token })
assert.match(closed.headers.get('Location')!, /ok=treated&updated=2&skipped=0&field=\d+&kind=disease&severity=high/)
const open = await db.selectFrom('detections').select(['kind', 'severity']).where('farm_id', '=', farm.id).where('status', '=', 'open').execute()
assert.deepEqual([open.filter(row => row.kind === 'disease').length, open.filter(row => row.severity === 'high').length, open.length], [0, 3, 271])

// Somebody who may only read is told a finding is unsure, and offered no button that would be refused.
await find(low, 'pest', 'medium', 1, 'review')
const reader = await visitor('reader@example.test')
assert(grantFarmTeamAccess({ farmId: farm.id, email: reader.email, displayName: 'Reader', role: 'contractor', fieldIds: null, invitedByUserId: owner.id }).ok)
const seen = await show('&kind=pest', reader.token)
if (seen.includes('pest medium 0')) {
  assert(seen.includes('{t:detections.needsReview}'))
  assert(!/value="(confirm|treated|dismiss)"/.test(seen))
}
assert(/value="confirm"/.test(await show('&kind=pest')))

// A read that fails is said, instead of "nothing found" and "no herds".
assert(!sick.includes('{t:dashboard.readFailed}'))
await db.unsafe('ALTER TABLE detections RENAME TO detections_away')
await db.unsafe('ALTER TABLE herds RENAME TO herds_away')
assert(!(await renderPage('dashboard', { token: owner.token, query: `farm=${farm.id}` })).includes('{t:today.clear}'), 'the start page never says all is well when it could not look')
for (const page of [PAGE, 'dashboard/herding', 'dashboard/fields', 'dashboard'])
  assert((await renderPage(page, { token: owner.token, query: `farm=${farm.id}` })).includes('{t:dashboard.readFailed}'), `${page} says it could not load everything`)
await db.unsafe('ALTER TABLE detections_away RENAME TO detections')
await db.unsafe('ALTER TABLE herds_away RENAME TO herds')
assert(!(await show('')).includes('{t:dashboard.readFailed}'), 'and stops saying so')

console.log(JSON.stringify({ oracle: 'detections-list' }))
