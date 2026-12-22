import assert from 'node:assert/strict'
import process from 'node:process'
import { database } from '@stacksjs/config'
import { db } from '@stacksjs/database'
import { mail } from '@stacksjs/email'
import { injectGlobalAutoImports } from '@stacksjs/server'
import { ingestSecurityTriggers } from '../../app/Support/security/incidents'
import type { FarmTeamRole } from '../../app/Support/team/access'
import { grantFarmTeamAccess } from '../../app/Support/team/access'
import { holding, visitor } from '../support/console-visitor'
import { unbalancedTags } from '../support/html-balance'
import { renderPage } from '../support/render-page'

const privateDatabase = process.env.DB_DATABASE_PATH
assert(privateDatabase, 'Private database path is required')
assert.equal(database.connections?.sqlite.database, privateDatabase, 'Private database admission')
mail.fake()
// The overview's example map comes from the published demonstration field.
const sync = Bun.spawnSync([process.execPath, '--no-install', '--no-env-file', 'node_modules/@stacksjs/buddy/dist/cli.js', 'catalog:sync'], { env: process.env, stdout: 'pipe', stderr: 'pipe' })
assert.equal(sync.exitCode, 0, `catalog:sync failed: ${sync.stderr.toString().slice(-600)}`)
await injectGlobalAutoImports()

const owner = await visitor('owner@example.test')
const farm = await holding(owner, 'Hillside', [{ name: 'Top Ten', hectares: 12.5 }, { name: 'Low Meadow', hectares: 7 }])
const mission = await db.insertInto('missions').values({ farm_id: farm.id, field_id: farm.fields[0], purpose: 'targeted-weed-control', status: 'complete', flown_at: '2026-06-01T06:00:00.000Z', hectares_covered: 12.5 } as any).returning(['id']).executeTakeFirst()
await db.insertInto('missions').values({ farm_id: farm.id, field_id: farm.fields[0], purpose: 'plant-disease-detection', status: 'scheduled' } as any).execute()
for (const field of farm.fields)
  await db.insertInto('detections').values({ mission_id: Number(mission!.id), field_id: field, farm_id: farm.id, kind: 'weed', label: `Thistle ${field}`, severity: 'high', status: 'open' } as any).execute()
await ingestSecurityTriggers(farm.id, { signals: [{ sensorName: 'Gate', kind: 'gate_contact', zoneLabel: 'Yard', subject: 'human', confidence: 0.9 }] }, new Date())

async function member(role: FarmTeamRole, fieldIds: number[] | null = null, tag: string = role) {
  const person = await visitor(`${tag}@example.test`)
  const granted = grantFarmTeamAccess({ farmId: farm.id, email: person.email, displayName: tag, role, fieldIds, invitedByUserId: owner.id })
  assert(granted.ok)
  return person
}
const manager = await member('co_manager')
const agronomist = await member('agronomist')
const contractor = await member('contractor')
const watch = await member('night_watch')
const fieldAgronomist = await member('agronomist', [farm.fields[0]!], 'one-field')

const NO_ACCESS = '{t:dashboard.noAccessTitle}'
/** The addresses the page's own forms post to; the footer's newsletter form is on every page. */
const posts = (html: string) => [...new Set([...html.split('</main>')[0]!.matchAll(/<form[^>]*method="POST"[^>]*action="([^"]+)"/gi)].map(match => match[1]!.replace(/\/\d+/g, '/{id}').replace(/\/[^/]*%7B[^/]*/g, '/{id}')))].sort()

// An open incident used to throw the rest of the page out of its layout.
const security = await renderPage('dashboard/security', { token: owner.token })
assert(security.includes('{t:securityConsole.openIncidentsTitle}'), 'the incident is on the page')
assert.deepEqual(unbalancedTags(security), [], 'every tag on the security page has its partner')
assert.deepEqual(unbalancedTags(`${security}</div>`).length, 1, 'and a stray one would be noticed')
for (const action of ['/api/emergency/halt', '/api/security/mode', '/api/security/permits', '/api/security/passes', '/api/security/kill-switches'])
  assert(posts(security).includes(action), `owner: ${action}`)

// The night watch answers incidents and can stop the fleet, and is offered nothing else.
const watchSecurity = await renderPage('dashboard/security', { token: watch.token })
assert.deepEqual(unbalancedTags(watchSecurity), [])
assert.deepEqual(posts(watchSecurity), ['/api/emergency/halt', '/api/security/incidents/{id}/respond'], 'night watch: only what the role may send')
const HANDLERS = ['issueBootstrapToken', 'startLoneWorker', 'requestBreakGlass']
const markup = (html: string) => html.replace(/<script[\s\S]*?<\/script>/g, '')
for (const handler of HANDLERS) {
  assert(markup(security).includes(handler), `owner: ${handler}`)
  assert(!markup(watchSecurity).includes(handler), `night watch: no ${handler}`)
}
// A co-manager runs security, but the role matrix leaves the fleet halt to the owner and the night watch.
const managerSecurity = await renderPage('dashboard/security', { token: manager.token })
assert(posts(managerSecurity).includes('/api/security/mode') && !posts(managerSecurity).includes('/api/emergency/halt'))

// Nobody who was not allowed to look is told there is nothing to see.
const cannotRead = {
  'dashboard/detections': [watch],
  'dashboard/fields': [watch],
  'dashboard/flights': [watch, agronomist],
  'dashboard/capabilities': [watch, agronomist],
  'dashboard/security': [agronomist, contractor],
}
for (const [page, people] of Object.entries(cannotRead)) {
  for (const person of people) {
    const html = await renderPage(page, { token: person.token })
    assert(html.includes(NO_ACCESS), `${person.email}: /${page} says the role does not include it`)
    for (const allClear of ['{t:detections.noneOpen}', '{t:fieldsConsole.noParcels}', '{t:flights.noneScheduled}', '{t:dashboard.noFlights}'])
      assert(!html.includes(allClear), `${person.email}: /${page} does not say ${allClear}`)
  }
}

// Detections: the agronomist closes them, the contractor reads them.
const agronomistDetections = await renderPage('dashboard/detections', { token: agronomist.token })
assert.deepEqual(posts(agronomistDetections), ['/api/dashboard/detection', '/api/dashboard/detections/bulk'])
const contractorDetections = await renderPage('dashboard/detections', { token: contractor.token })
assert(contractorDetections.includes('Thistle'), 'contractor: reads the detections')
assert.deepEqual(posts(contractorDetections), [], 'contractor: is offered no change')
// One field's agronomist sees that field's finding, and no button for the whole holding.
const oneField = await renderPage('dashboard/detections', { token: fieldAgronomist.token })
assert(oneField.includes(`Thistle ${farm.fields[0]}`) && !oneField.includes(`Thistle ${farm.fields[1]}`))
assert.deepEqual(posts(oneField), ['/api/dashboard/detection'])
assert(!oneField.includes('/api/dashboard/detections/export'), 'one field: no export of the whole holding')
// Each button is named after its finding, so 250 of them are not all called "Treated".
const names = [...agronomistDetections.matchAll(/value="treated"[^>]*aria-label="([^"]+)"/g)].map(match => match[1])
assert.equal(names.length, 2)
assert.equal(new Set(names).size, 2, 'the buttons have different names')

// Fields, flights and capabilities: forms only for who may send them.
assert.deepEqual(posts(await renderPage('dashboard/fields', { token: contractor.token })), [])
const agronomistFields = await renderPage('dashboard/fields', { token: agronomist.token })
assert(agronomistFields.includes('Top Ten') && !agronomistFields.includes('{t:fieldsConsole.herdsTitle}'), 'agronomist: fields, but no herds')
assert.deepEqual(posts(agronomistFields), ['/api/wildlife/rescue-links'], 'agronomist: shares finds, edits no field')
for (const page of ['dashboard/flights', 'dashboard/capabilities']) {
  assert.deepEqual(posts(await renderPage(page, { token: contractor.token })), [], `contractor: /${page} reads only`)
  assert(posts(await renderPage(page, { token: manager.token })).length > 0, `co-manager: /${page} has its forms`)
}

// The overview shows a panel only for what the role may read.
const watchOverview = await renderPage('dashboard', { token: watch.token })
assert(watchOverview.includes('{t:dashboard.roleLimited}'))
for (const hidden of ['{t:dashboard.noFlights}', '{t:dashboard.noFields}', '{t:dashboard.detectionsNote}', '{t:dashboard.fieldsNote}'])
  assert(!watchOverview.includes(hidden), `night watch: the overview does not show ${hidden}`)
const agronomistOverview = await renderPage('dashboard', { token: agronomist.token })
assert(agronomistOverview.includes('Top Ten') && !agronomistOverview.includes('{t:dashboard.flightsTitle}</h2>'))

// The demonstration field's map is an example, and goes once the holding has its own flight.
assert(!(await renderPage('dashboard', { token: owner.token })).includes('fieldmap'), 'a holding with a flight is shown no sample map')
const newcomer = await visitor('newcomer@example.test')
await holding(newcomer, 'Newfield', [{ name: 'First', hectares: 3 }])
const newcomerOverview = await renderPage('dashboard', { token: newcomer.token })
assert(newcomerOverview.includes('fieldmap') && newcomerOverview.includes('{t:dashboard.exampleMapNote}'), 'before the first flight the sample is shown, and says it is not their land')

console.log(JSON.stringify({ oracle: 'console-roles' }))
