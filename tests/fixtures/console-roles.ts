import assert from 'node:assert/strict'
import process from 'node:process'
import { assignRole } from '@stacksjs/auth/rbac'
import { database } from '@stacksjs/config'
import { db } from '@stacksjs/database'
import { mail } from '@stacksjs/email'
import { injectGlobalAutoImports } from '@stacksjs/server'
import { createContractorTicket } from '../../app/Support/fleet/contractor-tickets'
import { ingestSecurityTriggers } from '../../app/Support/security/incidents'
import type { FarmTeamRole } from '../../app/Support/team/access'
import { closeLoneWorkerSession, startLoneWorkerSession } from '../../app/Support/security/lone-worker-safety'
import { FARM_ROLE_PERMISSIONS, grantFarmTeamAccess } from '../../app/Support/team/access'
import { recordHoldingAudit } from '../../app/Support/security/holding-audit'
import { countText, fillPlaceholders, formatDay, translationsFor } from '../../app/Support/translations'
import { holding, read, visitor } from '../support/console-visitor'
import { unbalancedTags } from '../support/html-balance'
import { renderPage, visibleText } from '../support/render-page'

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
/** The addresses the page's own forms post to; the header sign-out and footer newsletter forms are on every page. */
const posts = (html: string) => [...new Set([...(html.split('<main')[1] ?? html).split('</main>')[0]!.matchAll(/<form[^>]*method="POST"[^>]*action="([^"]+)"/gi)].map(match => match[1]!.replace(/\/\d+/g, '/{id}').replace(/\/[^/]*%7B[^/]*/g, '/{id}')))].sort()

// An open incident used to throw the rest of the page out of its layout.
const security = await renderPage('dashboard/security', { token: owner.token })
assert(security.includes('{t:securityConsole.openIncidentsTitle}'), 'the incident is on the page')
assert.match(await renderPage('dashboard/security', { token: owner.token, locale: 'nl' }), /class="m-0 font-semibold[^>]*>[^<]*\(Persoon\)/, 'who set it off is named in the reader\'s language')
assert.deepEqual(unbalancedTags(security), [], 'every tag on the security page has its partner')
assert.deepEqual(unbalancedTags(`${security}</div>`).length, 1, 'and a stray one would be noticed')
for (const action of ['/api/emergency/halt', '/api/security/mode', '/api/security/permits', '/api/security/passes', '/api/security/kill-switches'])
  assert(posts(security).includes(action), `owner: ${action}`)

// The night watch answers incidents and can stop the fleet, and is offered nothing else.
const watchSecurity = await renderPage('dashboard/security', { token: watch.token })
assert.deepEqual(unbalancedTags(watchSecurity), [])
assert.deepEqual(posts(watchSecurity), ['/api/emergency/halt', '/api/security/incidents/{id}/respond'], 'night watch: only what the role may send')
const HANDLERS = ['issueBootstrapToken', 'name="ropsAndPtoChecked"', 'id="break-glass"']
const markup = (html: string) => html.replace(/<script[\s\S]*?<\/script>/g, '')
for (const handler of HANDLERS) {
  assert(markup(security).includes(handler), `owner: ${handler}`)
  assert(!markup(watchSecurity).includes(handler), `night watch: no ${handler}`)
}
const managerSecurity = await renderPage('dashboard/security', { token: manager.token })
assert(posts(managerSecurity).includes('/api/security/mode'))
assert(posts(managerSecurity).includes('/api/security/break-glass'), 'a manager may ask for break-glass access')
assert(!posts(security).includes('/api/security/break-glass'), 'the owner has nothing to ask for')
assert.equal(posts(managerSecurity).includes('/api/emergency/halt'), FARM_ROLE_PERMISSIONS.co_manager.includes('emergency:halt'), 'the halt is offered exactly when the role may send it')

// Everyone who works here can start their own safety timer from the overview,
// and then sees it there with the buttons to check in and end it.
for (const person of [owner, manager, agronomist, contractor, watch, fieldAgronomist]) {
  const overview = await renderPage('dashboard', { token: person.token })
  assert.deepEqual(unbalancedTags(overview), [], `${person.email}: overview tags`)
  assert(markup(overview).includes('name="ropsAndPtoChecked"'), `${person.email}: can start a timer`)
}
const solo = startLoneWorkerSession({ farmId: farm.id, workerId: contractor.email, taskType: 'night_harvest', locationLabel: 'Far Field', ropsAndPtoChecked: true })
assert(solo.ok)
const working = markup(await renderPage('dashboard', { token: contractor.token }))
assert(working.includes('Far Field') && working.includes('value="check_in"') && working.includes('value="close"') && !working.includes('name="ropsAndPtoChecked"'))
assert(!markup(await renderPage('dashboard', { token: agronomist.token })).includes('Far Field'), 'a colleague\'s whereabouts are not shown')
assert(closeLoneWorkerSession(farm.id, solo.session.id, contractor.email).ok)

// Staff open any holding, are told so, can switch to another, and are offered no change on it.
await db.unsafe('INSERT OR IGNORE INTO roles(name, guard_name) VALUES (\'admin\', \'web\')')
const staff = await visitor('staff@example.test')
await assignRole({ id: staff.id }, 'admin')
for (const page of ['dashboard/people', 'dashboard/requests', 'dashboard/directory']) {
  const html = await renderPage(page, { token: staff.token, locale: 'de' })
  assert.deepEqual(unbalancedTags(html), [], page)
  assert(html.includes('data-live-search') && html.includes('data-search-results'), page)
  if (page === 'dashboard/people')
    assert(html.includes('<table class="console-table admin-table">') && html.includes('owner@example.test'))
}
await holding(await visitor('second-owner@example.test'), 'Valley Farm', [{ name: 'Long Acre', hectares: 4 }])
for (const page of ['dashboard', 'dashboard/fields', 'dashboard/flights', 'dashboard/detections', 'dashboard/herding', 'dashboard/fleet', 'dashboard/drone', 'dashboard/capabilities', 'dashboard/security', 'dashboard/sustainability', 'dashboard/seasons', 'dashboard/trees', 'dashboard/weather', 'dashboard/portfolio', 'dashboard/replay']) {
  const html = await renderPage(page, { token: staff.token, query: `farm=${farm.id}` })
  assert.deepEqual(unbalancedTags(html), [], `staff: ${page} tags`)
  assert(html.includes('{t:staffView.readOnly}') && html.includes('Hillside') && html.includes('Valley Farm'), `staff: ${page} names the holding and the others`)
  assert(!html.includes(NO_ACCESS), `staff: ${page} is readable`)
  // Registering a holding of their own is not a change to anybody's.
  assert.deepEqual(posts(html).filter(path => path !== '/api/account/onboarding'), [], `staff: ${page} offers no change`)
}
assert(!(await renderPage('dashboard', { token: owner.token })).includes('{t:staffView.title}'), 'the owner sees no staff bar')

// Nobody who was not allowed to look is told there is nothing to see.
const cannotRead = {
  'dashboard/detections': [watch],
  'dashboard/fields': [watch],
  'dashboard/flights': [watch, agronomist],
  'dashboard/drone': [watch, agronomist],
  'dashboard/capabilities': [watch, agronomist],
  'dashboard/security': [agronomist, contractor],
  'dashboard/weather': [watch],
  'dashboard/seasons': [watch],
}
for (const [page, people] of Object.entries(cannotRead)) {
  for (const person of people) {
    const html = await renderPage(page, { token: person.token })
    assert(html.includes(NO_ACCESS), `${person.email}: /${page} says the role does not include it`)
    for (const allClear of ['{t:detections.noneOpen}', '{t:fieldsConsole.noParcels}', '{t:flights.noneScheduled}', '{t:dashboard.noFlights}'])
      assert(!html.includes(allClear), `${person.email}: /${page} does not say ${allClear}`)
  }
}

// Every download a page offers opens for the person it is offered to.
for (const person of [owner, manager, agronomist, contractor, watch, fieldAgronomist, staff]) {
  const offered = new Set<string>()
  for (const page of ['dashboard', 'dashboard/fields', 'dashboard/flights', 'dashboard/detections', 'dashboard/herding', 'dashboard/fleet', 'dashboard/security', 'dashboard/sustainability', 'dashboard/integrations', 'dashboard/portfolio']) {
    const html = markup(await renderPage(page, { token: person.token, query: `farm=${farm.id}` }))
    for (const [, href] of html.matchAll(/href="(\/api\/[^"]+)"/g))
      offered.add(href!.replaceAll('&amp;', '&'))
  }
  assert(person === watch || offered.size > 0, `${person.email} is offered downloads`)
  // An endless stream has no answer to wait for.
  for (const href of offered) {
    if (href.startsWith('/api/stream/'))
      continue
    const answer = await read(href, person.token)
    // An evidence file asks for the password again first: a browser is sent to that page.
    if (answer.status === 403 && (await answer.clone().json() as { code?: string }).code === 'step_up_required')
      continue
    assert(![401, 403].includes(answer.status), `${person.email}: ${href} answers ${answer.status}`)
  }
}

// Detections: the agronomist closes them, the contractor reads them.
const agronomistDetections = await renderPage('dashboard/detections', { token: agronomist.token })
assert.deepEqual(posts(agronomistDetections), ['/api/dashboard/detection', '/api/dashboard/detections', '/api/dashboard/detections/bulk'])
const contractorDetections = await renderPage('dashboard/detections', { token: contractor.token })
assert(contractorDetections.includes('Thistle'), 'contractor: reads the detections')
assert.deepEqual(posts(contractorDetections), [], 'contractor: is offered no change')
// One field's agronomist sees that field's finding, and no button for the whole holding.
const oneField = await renderPage('dashboard/detections', { token: fieldAgronomist.token })
assert(oneField.includes(`Thistle ${farm.fields[0]}`) && !oneField.includes(`Thistle ${farm.fields[1]}`))
assert.deepEqual(posts(oneField), ['/api/dashboard/detection', '/api/dashboard/detections'])
assert(!oneField.includes('/api/dashboard/detections/export'), 'one field: no export of the whole holding')
// Each button is named after its finding, so 250 of them are not all called "Treated".
const buttonNames = [...agronomistDetections.matchAll(/value="treated"[^>]*aria-label="([^"]+)"/g)].map(match => match[1])
assert.equal(buttonNames.length, 2)
assert.equal(new Set(buttonNames).size, 2, 'the buttons have different names')

// Fields, flights and capabilities: forms only for who may send them.
assert.deepEqual(posts(await renderPage('dashboard/fields', { token: contractor.token })), [])
const agronomistFields = await renderPage('dashboard/fields', { token: agronomist.token })
assert(agronomistFields.includes('Top Ten') && !agronomistFields.includes('{t:fieldsConsole.herdsTitle}'), 'agronomist: fields, but no herds')
assert.deepEqual(posts(agronomistFields), ['/api/wildlife/rescue-links'], 'agronomist: shares finds, edits no field')
for (const page of ['dashboard/flights', 'dashboard/capabilities', 'dashboard/drone']) {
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

// The fleet page's forms are the owner's, and its calendar link follows the calendar permission.
const contractorFleet = await renderPage('dashboard/fleet', { token: contractor.token })
assert.deepEqual(posts(contractorFleet), [])
assert(!contractorFleet.includes('/api/calendar/holding.ics'))
// A ticket issued to the contractor's address is on their overview, and on nobody else's.
const job = { farmId: farm.id, contractorName: 'MR Nord', taskKind: 'harvesting' as const, fieldName: 'Top Ten', plannedHectares: 12.5, rateEurPerHa: 40 }
const theirTicket = createContractorTicket({ ...job, contractorEmail: contractor.email })
const otherTicket = createContractorTicket(job)
const contractorOverview = await renderPage('dashboard', { token: contractor.token })
assert(contractorOverview.includes(theirTicket.ticketId) && !contractorOverview.includes(otherTicket.ticketId))
assert(posts(contractorOverview).includes('/api/fleet/contractor-tickets/complete'))
for (const person of [owner, manager, agronomist])
  assert(!(await renderPage('dashboard', { token: person.token })).includes(theirTicket.ticketId))
assert(posts(await renderPage('dashboard/fleet', { token: manager.token })).includes('/api/fleet/contractor-tickets/complete'), 'co-manager: records outcomes on the fleet page')
assert.deepEqual(new Set(posts(await renderPage('dashboard/fleet', { token: owner.token }))), new Set(['/api/fleet/contractor-tickets', '/api/fleet/contractor-tickets/complete', '/api/fleet/occurrences']))
assert.deepEqual(posts(await renderPage('dashboard/sustainability', { token: agronomist.token })), [], 'agronomist: reads the lots, records none')

// The portfolio leaves a dash where this person was not allowed to look, on the page and in the API.
const watchPortfolio = visibleText(await renderPage('dashboard/portfolio', { token: watch.token }))
const agronomistPortfolio = visibleText(await renderPage('dashboard/portfolio', { token: agronomist.token }))
const names = translationsFor('en').portfolioConsole
assert(!watchPortfolio.includes(countText(0, names.detectionsOne, names.detectionsOther)) && watchPortfolio.includes(countText(1, names.incidentsOne, names.incidentsOther)))
assert(agronomistPortfolio.includes(countText(2, names.detectionsOne, names.detectionsOther)) && !agronomistPortfolio.includes(countText(0, names.incidentsOne, names.incidentsOther)))
const rollup = async (token: string) => (await (await read('/api/portfolio/summary', token)).json() as { data: { totalOpenIncidents: number | null, holdings: { openSecurityIncidents: number | null }[] } }).data
assert.equal((await rollup(agronomist.token)).totalOpenIncidents, null)
assert.equal((await rollup(agronomist.token)).holdings[0]!.openSecurityIncidents, null)
assert.equal((await rollup(watch.token)).totalOpenIncidents, 1)

// Access that has ended does not look current.
const past = await visitor('past@example.test')
grantFarmTeamAccess({ farmId: farm.id, email: past.email, displayName: 'Last season', role: 'contractor', validDays: 14, invitedByUserId: owner.id, now: new Date(Date.now() - 30 * 86_400_000) })
const team = await renderPage('dashboard/team', { token: owner.token })
const row = team.match(/<li[^>]*>(?:(?!<\/li>)[\s\S])*Last season(?:(?!<\/li>)[\s\S])*<\/li>/)?.[0] ?? ''
const ended = fillPlaceholders(translationsFor('en').teamConsole.expiredOn, { date: formatDay(new Date(Date.now() - 16 * 86_400_000).toISOString(), 'en') })
assert(row.includes(ended), 'the grant says when access ended')
assert(!row.includes('/revoke'), 'and offers nothing to revoke')
assert.equal((team.match(/\/api\/team\/grants\/[^/"]+\/revoke/g) ?? []).length, 5, 'the live grants can be revoked')
assert.match(visibleText(team).replace(/\s+/g, ' '), /grantsTitle\} \(5\)/, 'and the count is of live access')

// The account page: the owner's activity log and holding profile are the owner's alone.
recordHoldingAudit(farm.id, { actor: owner.email, action: 'team.access_granted', target: 'secret-target' })
const ownAccount = await renderPage('account', { token: owner.token })
assert.deepEqual(unbalancedTags(ownAccount), [])
assert.match(ownAccount, /class="of-avatar"[^>]*>O<\/span>/)
assert.equal(ownAccount.split('id="theme-toggle"').length, 2, 'light and dark are offered once')
assert.match(ownAccount, /<details class="nav-profile">(?:(?!<\/details>)[\s\S])*id="theme-toggle"/, 'and in the profile menu')
assert.ok(ownAccount.indexOf('brand-word') < ownAccount.indexOf('id="of-cmd-open"') && ownAccount.indexOf('id="of-cmd-open"') < ownAccount.indexOf('class="flex flex-1'), 'the search is beside the name')
const germanTrees = await renderPage('trees', { token: owner.token, locale: 'de' })
assert.match(germanTrees, /href="\/dashboard" class="nav-link"/, 'the way back to the farm is there')
assert.doesNotMatch(germanTrees, /href="\/farms" class="nav-link"[^>]*aria-current="page"/)
assert(ownAccount.includes('secret-target') && posts(ownAccount).includes('/api/account/farm'))
assert(ownAccount.includes(translationsFor('en').enums.auditAction.team_access_granted) && !ownAccount.includes('team.access_granted'), 'in words, not as a code')
for (const person of [manager, agronomist, watch]) {
  const account = await renderPage('account', { token: person.token })
  assert(!account.includes('secret-target') && !posts(account).includes('/api/account/farm') && !account.includes('{t:account.hashChainLabel}'), `${person.email}: no log and no profile form`)
  assert(posts(account).includes('/api/account/sessions/revoke-others'), 'but their own sessions')
}

console.log(JSON.stringify({ oracle: 'console-roles' }))
