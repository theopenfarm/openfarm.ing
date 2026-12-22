import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import process from 'node:process'
import { Auth, authCookieName } from '@stacksjs/auth'
import { database } from '@stacksjs/config'
import { db } from '@stacksjs/database'
import { mail } from '@stacksjs/email'
import { serverResponse } from '@stacksjs/router'
import { injectGlobalAutoImports } from '@stacksjs/server'
import { renderTemplate } from '@stacksjs/stx/render'
import { registerHoldingWebhook } from '../../app/Support/integrations/webhooks'
import { opsKvUpdate } from '../../app/Support/sqlite-kv'
import { requestHoldingBreakGlass } from '../../app/Support/security/breakglass-dlp'
import { hashSecurityPin, setHoldingDuressPins } from '../../app/Support/security/resilience'
import { grantFarmTeamAccess } from '../../app/Support/team/access'
import de from '../../resources/translations/de.json'
import en from '../../resources/translations/en.json'
import nl from '../../resources/translations/nl.json'

const privateDatabase = process.env.DB_DATABASE_PATH
assert(privateDatabase, 'Private database path is required')
assert.equal(database.connections?.sqlite.database, privateDatabase, 'Private database admission')
mail.fake()

const sync = Bun.spawnSync([process.execPath, '--no-install', '--no-env-file', 'node_modules/@stacksjs/buddy/dist/cli.js', 'catalog:sync'], { env: process.env, stdout: 'pipe', stderr: 'pipe' })
assert.equal(sync.exitCode, 0, `catalog:sync failed: ${sync.stderr.toString().slice(-600)}`)
await injectGlobalAutoImports()

// A signed-in farmer with a holding, so every console renders its signed-in branch.
const origin = 'http://localhost'
const user = await db.insertInto('users').values({ name: 'Console farmer', email: 'console-farmer@example.test', password: 'not-a-production-password-1234' }).returningAll().executeTakeFirst()
assert(user?.id)
const session = await Auth.loginUsingId(Number(user.id))
assert(session)
const token = String(session.token)
const onboarded = await serverResponse(new Request(`${origin}/api/account/onboarding`, {
  method: 'POST',
  headers: { 'Accept': 'application/json', 'Content-Type': 'application/json', 'Origin': origin, 'Sec-Fetch-Site': 'same-origin', 'Cookie': `${authCookieName()}=${token}` },
  body: JSON.stringify({ name: 'Hillside', region: 'Bavaria', segment: 'arable', hectares: 42, first_field_name: 'Top Ten', first_field_hectares: 6.5, first_field_crop: 'Spring barley' }),
}))
assert(onboarded instanceof Response)
assert.equal(onboarded.status, 201)

type Tree = { [key: string]: string | Tree }
const LOCALES = { en: en as Tree, de: de as Tree, nl: nl as Tree }

function lookup(tree: Tree, key: string): string | undefined {
  let node: string | Tree | undefined = tree
  for (const part of key.split('.')) {
    if (!node || typeof node !== 'object')
      return undefined
    node = node[part]
  }
  return typeof node === 'string' ? node : undefined
}

const PAGES = [
  'account',
  'dashboard',
  'dashboard/capabilities',
  'dashboard/detections',
  'dashboard/fields',
  'dashboard/fleet',
  'dashboard/flights',
  'dashboard/herding',
  'dashboard/integrations',
  'dashboard/planning',
  'dashboard/portfolio',
  'dashboard/seasons',
  'dashboard/security',
  'dashboard/surveys',
  'dashboard/sustainability',
  'dashboard/team',
  'dashboard/weather',
]

async function render(page: string, locale: keyof typeof LOCALES, as = token): Promise<string> {
  const scope = globalThis as { requestContext?: unknown, __stxServeContext?: unknown }
  const prefix = locale === 'en' ? '' : `/${locale}`
  scope.requestContext = {
    url: () => `${origin}${prefix}/${page}`,
    cookie: (name: string) => name === authCookieName() ? as : null,
  }
  scope.__stxServeContext = { locale }
  return await renderTemplate(resolve(`resources/views/${page}.stx`), {
    options: { partialsDir: resolve('resources/partials'), layoutsDir: resolve('resources/views/layouts') },
    processClientScripts: false,
    templateOnly: true,
  })
}

/** The page's text as a visitor sees it: markup, scripts and styles removed. */
function visibleText(html: string): string {
  return html
    .replace(/<script\b[\s\S]*?<\/script>/g, ' ')
    .replace(/<style\b[\s\S]*?<\/style>/g, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<[^>]+>/g, ' ')
}

let rendered = 0
for (const page of PAGES) {
  const texts: Record<string, string> = {}
  for (const locale of Object.keys(LOCALES) as (keyof typeof LOCALES)[]) {
    const html = await render(page, locale)
    const where = `${locale} /${page}`
    assert(html.includes('console-shell'), `${where}: the signed-in console rendered`)

    // Every marker names a string this language has, as the server would substitute it.
    const missing = [...html.matchAll(/\{t!?:([a-z][\w.-]*)\}/gi)].map(m => m[1]!).filter(key => lookup(LOCALES[locale], key) === undefined)
    assert.deepEqual([...new Set(missing)], [], `${where}: markers without a translation`)
    const translated = html.replace(/\{t!?:([a-z][\w.-]*)\}/gi, (_m, key: string) => lookup(LOCALES[locale], key)!)

    const text = visibleText(translated)
    const unfilled = text.match(/\{[a-z][a-zA-Z]*\}/g)
    assert.equal(unfilled, null, `${where}: placeholders left unfilled: ${unfilled?.join(', ')}`)
    for (const broken of ['undefined', 'NaN', '[object Object]'])
      assert(!new RegExp(`(^|[^\\w])${broken.replace(/[[\]]/g, '\\$&')}([^\\w]|$)`).test(text), `${where}: shows "${broken}"`)
    texts[locale] = text
    rendered++
  }
  assert.notEqual(texts.de, texts.en, `/${page}: German differs from English`)
  assert.notEqual(texts.nl, texts.en, `/${page}: Dutch differs from English`)
}

// The consoles show the holding's own records, and label anything worked out
// from sample inputs. With no drone registered the logbook says so; a drone
// whose record lacks insurance, registration and battery cycles is grounded
// and named as missing them, never cleared on invented values.
const ownHolding = await db.selectFrom('farms').select(['id']).where('user_id', '=', Number(user.id)).executeTakeFirst()
assert(ownHolding?.id)
await db.deleteFrom('drones').where('farm_id', '=', Number(ownHolding.id)).execute()
const fleetEmpty = await render('dashboard/fleet', 'en')
assert(fleetEmpty.includes('{t:fleetConsole.noDronesYet}'), 'fleet: no drone, so the logbook says none is registered')
assert(!fleetEmpty.includes('OF-CLASSB-01') && !fleetEmpty.includes('OFR1-ROVER-01'), 'fleet: no reference drones are listed')
assert(fleetEmpty.includes('{t:fleetConsole.noCompletedTickets}'), 'fleet: with no completed ticket there is nothing to bill')
assert(fleetEmpty.includes('{t:dashboard.workedExample}'), 'fleet: sample-input panels are labelled')
await db.insertInto('drones').values({ farm_id: Number(ownHolding.id), callsign: 'HS-01', model: 'Survey Class B', payload: 'rgb', status: 'docked', station: 'Barn', battery_percent: 80, flight_hours: 12 }).execute()
const fleetOne = await render('dashboard/fleet', 'en')
assert(fleetOne.includes('HS-01'), 'fleet: the registered drone is listed')
assert(fleetOne.includes('{t:enums.airworthiness.grounded}'), 'fleet: a drone without its logbook records is grounded')
for (const entry of ['insurance', 'operator_registration', 'battery_cycles', 'inspection'])
  assert(fleetOne.includes(`{t:fleetConsole.unrecorded.${entry}}`), `fleet: names the missing ${entry}`)
const portfolioPage = await render('dashboard/portfolio', 'en')
assert(portfolioPage.includes('No cooperative benchmark is published yet'), 'portfolio: no benchmark is claimed before one is pooled')
assert(!/\d+ published · \d+ suppressed/.test(portfolioPage), 'portfolio: no counts from sample figures')

// The weather page: no forecast is asked for a field without a position, a
// failed one shows no plan, and another holding's field cannot be asked for.
const weatherField = await db.selectFrom('fields').select(['id', 'farm_id']).where('name', '=', 'Top Ten').executeTakeFirst()
assert(weatherField?.id)
const realFetch = globalThis.fetch
let forecastCalls = 0
let forecastStatus = 503
const forecastStart = Math.floor(Date.now() / 3_600_000) * 3_600_000
const everyHour = (value: number) => Array.from({ length: 30 }, () => value)
globalThis.fetch = Object.assign(async () => {
  forecastCalls++
  return Response.json({
    utc_offset_seconds: 0,
    hourly: { time: everyHour(0).map((_, i) => new Date(forecastStart + i * 3_600_000).toISOString().slice(0, 16)), temperature_2m: everyHour(-3), temperature_80m: everyHour(-4), relative_humidity_2m: everyHour(95), dew_point_2m: everyHour(-4), precipitation: everyHour(0), wind_speed_10m: everyHour(1), wind_gusts_10m: everyHour(2), visibility: everyHour(20_000) },
    hourly_units: { temperature_2m: '°C', temperature_80m: '°C', relative_humidity_2m: '%', dew_point_2m: '°C', precipitation: 'mm', wind_speed_10m: 'm/s', wind_gusts_10m: 'm/s', visibility: 'm' },
  }, { status: forecastStatus })
}, { preconnect: realFetch.preconnect }) as typeof fetch
try {
  assert((await render('dashboard/weather', 'en')).includes('{t:weatherConsole.noPosition}'), 'weather: says the field has no position')
  assert.equal(forecastCalls, 0, 'weather: and asks for no forecast')
  await db.updateTable('fields').set({ latitude: 48.7, longitude: 11.9 }).where('id', '=', Number(weatherField.id)).execute()
  const failedForecast = await render('dashboard/weather', 'en')
  assert(failedForecast.includes('{t:weatherConsole.unavailable}') && !failedForecast.includes('{t:weatherConsole.frostTitle}'), 'weather: no plan without a forecast')
  forecastStatus = 200
  const frostPage = await render('dashboard/weather', 'en')
  assert(frostPage.includes('<strong>{t:weatherConsole.frost}</strong>') && frostPage.includes('{t:weatherConsole.noSpray}'), 'weather: a frozen, damp day has frost and no spray window')
  assert.match(visibleText(frostPage), /-3 °C/)
  const { fieldOutlook } = await import('../../app/Support/agronomy/field-outlook')
  const options = { timeZone: 'Europe/Berlin' }
  assert.equal((await fieldOutlook(Number(weatherField.farm_id), [], String(weatherField.id), options)).state, 'no_fields', 'weather: a role without fields sees none')
  assert.equal((await fieldOutlook(Number(weatherField.farm_id) + 1000, null, String(weatherField.id), options)).selected, null, 'weather: not through another holding')
}
finally {
  globalThis.fetch = realFetch
}
const sustainabilityPage = await render('dashboard/sustainability', 'en')
assert(sustainabilityPage.includes('{t:sustainabilityConsole.estimateNote}'), 'sustainability: estimates from typical rates are labelled')

// A parcel's edit form offers its own status. It used to offer "active" for
// every parcel, so saving a fallow one reactivated it.
await db.updateTable('fields').set({ status: 'fallow' }).where('name', '=', 'Top Ten').execute()
const fieldsPage = await render('dashboard/fields', 'en')
assert.match(fieldsPage, /<option value="fallow"\s+selected/, 'the fallow parcel\'s form has fallow selected')
assert.doesNotMatch(fieldsPage, /<option value="active"\s+selected/, 'and not active')
assert(fieldsPage.includes('{t:enums.fieldStatus.fallow}</p>'), 'its row shows the fallow status')

// A finding the model was unsure of asks the farmer to confirm it; a sure one does not.
const parcel = await db.selectFrom('fields').select(['id']).where('name', '=', 'Top Ten').executeTakeFirst()
assert(parcel?.id)
const survey = await db.insertInto('missions').values({ farm_id: Number(ownHolding.id), field_id: Number(parcel.id), purpose: 'field-mapping', status: 'complete', flown_at: '2026-04-18T06:40:00.000Z' }).returning(['id']).executeTakeFirst()
assert(survey?.id)
const finding = { mission_id: Number(survey.id), field_id: Number(parcel.id), kind: 'weed' as const, label: 'Creeping thistle', severity: 'medium' as const, area_m2: 38, x: 0.4, y: 0.2 }
await db.insertInto('detections').values({ ...finding, confidence: 0.9, status: 'open' }).execute()
assert(!(await render('dashboard/detections', 'en')).includes('{t:detections.needsReview}'), 'a sure finding has no review mark')
await db.insertInto('detections').values({ ...finding, confidence: 0.4, status: 'review', latitude: 52.61, longitude: 10.07 }).execute()
const reviewPage = await render('dashboard/detections', 'en')
assert.equal(reviewPage.split('{t:detections.needsReview}').length - 1, 1, 'only the unsure finding is marked for review')
assert.match(reviewPage, /name="intent" value="confirm"/, 'and it can be confirmed')
assert.equal(reviewPage.split('destination=52.61,10.07').length - 1, 1, 'the finding with a position has a way there; the other has none')
// An emergency move waiting for an answer, while an incident nobody has placed
// on a block is open: whoever authorises it is told. A rotation is not, as the
// open incident holds it back anyway.
const holdingFields = await db.selectFrom('fields').select(['id']).where('farm_id', '=', Number(ownHolding.id)).execute()
const mob = await db.insertInto('herds').values({ farm_id: Number(ownHolding.id), field_id: Number(holdingFields[0]!.id), name: 'Ewes', slug: 'ewes', head_count: 40 } as any).returningAll().executeTakeFirst()
assert(mob?.id)
const waitingMove = await db.insertInto('herd_moves').values({ farm_id: Number(ownHolding.id), herd_id: Number(mob.id), from_field_id: Number(holdingFields[0]!.id), to_field_id: Number(holdingFields[0]!.id), reason: 'hazard', status: 'planned' } as any).returningAll().executeTakeFirst()
assert(waitingMove?.id)
assert(!(await render('dashboard/herding', 'en')).includes('{t:herdingConsole.unplacedThreat}'), 'herding: no incident, no warning')
await db.insertInto('security_incidents').values({ farm_id: Number(ownHolding.id), threat_kind: 'fire_hotspot', severity: 'high', status: 'open' } as any).execute()
assert((await render('dashboard/herding', 'en')).includes('{t:herdingConsole.unplacedThreat}'), 'herding: the person deciding is told an incident has no block')
await db.updateTable('herd_moves').set({ reason: 'rotation' }).where('id', '=', Number(waitingMove.id)).execute()
assert(!(await render('dashboard/herding', 'en')).includes('{t:herdingConsole.unplacedThreat}'))

// A proposal says when it lapses as a proposal, not as an authorisation.
await db.updateTable('herd_moves').set({ expires_at: new Date(Date.now() + 3_600_000).toISOString() }).where('id', '=', Number(waitingMove.id)).execute()
const proposalPage = visibleText(await render('dashboard/herding', 'en'))
assert.match(proposalPage, /This proposal lapses at \d/)
assert.doesNotMatch(proposalPage, /Authorisation lapses/)
// The incident map shows what was sent to look: the rover, the drone, or both.
const { ingestSecurityTriggers } = await import('../../app/Support/security/incidents')
const holdingId = Number(ownHolding.id)
const seen = await ingestSecurityTriggers(holdingId, { signals: [{ sensorName: 'Gate cam', kind: 'fire_thermal', zoneLabel: 'Barn', subject: 'fire', confidence: 0.95 }] })
assert(seen.ok)
for (const [platform, rover, drone] of [['ofr1_rover', true, false], ['drone', false, true], ['dual_air_ground', true, true], ['fixed_only', false, false]] as const) {
  await db.updateTable('security_incidents').set({ verification_platform: platform }).where('id', '=', seen.incident.id).execute()
  const map: string = (await render('dashboard/security', 'en')).split('<svg').map(part => part.split('</svg>')[0]!).find(svg => svg.includes(`id="sec-mask-dash-inc-${seen.incident.id}"`)) ?? ''
  assert(map.includes('Dock'), `${platform}: the incident has a map`)
  assert.equal(map.includes('OFR-1'), rover, `${platform}: rover on the map`)
  assert.equal(/Drone \(\d+ m AGL\)/.test(map), drone, `${platform}: drone on the map`)
}

// The permit form says whether a control room is saved without printing its
// address, and the integrations page which ways to be told the holding has.
await db.deleteFrom('security_permits').where('farm_id', '=', holdingId).execute()
await db.insertInto('security_permits').values({ farm_id: holdingId, control_room_webhook_url: 'https://nsl.example.de/secret-path' } as any).execute()
const permitForm = await render('dashboard/security', 'en')
assert(permitForm.includes('{t:securityConsole.controlRoomSaved}') && permitForm.includes('name="control_room_remove"'))
assert(!permitForm.includes('secret-path'), 'the saved address is not printed')
const registered = registerHoldingWebhook({ farmId: holdingId, label: 'Receiver', url: 'https://receiver.example.de/hook', events: ['incident.created'] })
assert(registered.ok)
assert(!(await render('dashboard/integrations', 'en')).includes('value="resume"'), 'an active webhook needs no resume')
opsKvUpdate<any>('webhooks:subs', String(holdingId), subs => ({ value: subs.map((sub: any) => ({ ...sub, active: false, pausedReason: 'HTTP 500' })), result: undefined }))
const paused = await render('dashboard/integrations', 'en')
assert(paused.includes('value="resume"'), 'a paused one offers it')
assert(paused.includes('{t:integrationsConsole.channelPhone}'), 'the page says there are no calls or SMS')

// A night watch sees the security console and nothing their role leaves out:
// no team list, no integrations, no herding, and no field of the holding.
const farm = await db.selectFrom('farms').select(['id']).where('user_id', '=', Number(user.id)).executeTakeFirst()
assert(farm?.id)
const watcher = await db.insertInto('users').values({ name: 'Night watch', email: 'night-watch@example.test', password: 'not-a-production-password-1234', email_verified_at: new Date().toISOString() }).returningAll().executeTakeFirst()
assert(watcher?.id)
const watcherSession = await Auth.loginUsingId(Number(watcher.id))
assert(watcherSession)
const granted = grantFarmTeamAccess({ farmId: Number(farm.id), email: 'night-watch@example.test', displayName: 'Night watch', role: 'night_watch', invitedByUserId: Number(user.id) })
assert(granted.ok)
const watcherToken = String(watcherSession.token)
for (const page of ['dashboard/team', 'dashboard/integrations', 'dashboard/herding', 'dashboard/fleet', 'dashboard/sustainability']) {
  const html = await render(page, 'en', watcherToken)
  assert(html.includes('{t:dashboard.noAccessTitle}'), `night watch: /${page} shows the no-access panel`)
  assert(!html.includes('console-farmer@example.test'), `night watch: /${page} shows no owner details`)
}
const watchSecurity = await render('dashboard/security', 'en', watcherToken)
assert(!watchSecurity.includes('{t:dashboard.noAccessTitle}'), 'night watch: the security console opens')
for (const page of ['dashboard/fields', 'dashboard/flights', 'dashboard/detections', 'dashboard/seasons', 'dashboard/weather', 'dashboard'])
  assert(!(await render(page, 'en', watcherToken)).includes('Top Ten'), `night watch: /${page} shows no field`)

// "Revoke all" is offered only for someone holding more than one grant.
assert(!(await render('dashboard/team', 'en')).includes('{t:teamConsole.revokeAll}'), 'one grant: no "revoke all"')
assert(grantFarmTeamAccess({ farmId: Number(farm.id), email: 'night-watch@example.test', displayName: 'Night watch', role: 'agronomist', invitedByUserId: Number(user.id) }).ok)
assert((await render('dashboard/team', 'en')).includes('{t:teamConsole.revokeAll}'), 'two grants: "revoke all"')
// Crop history: the owner sees a margin once every cost is in, a contractor
// sees the crops and yields without the money, and a night watch sees neither.
const seasonField = Number(weatherField.id)
await db.insertInto('field_seasons').values([
  { farm_id: Number(farm.id), field_id: seasonField, year: 2025, crop: 'Rapeseed', yield_t_ha: 4, price_eur_t: 500, seed_eur_ha: 100, fertiliser_eur_ha: 300, protection_eur_ha: 200, machinery_eur_ha: 277 },
  { farm_id: Number(farm.id), field_id: seasonField, year: 2024, crop: 'Durum', yield_t_ha: 6, price_eur_t: 333 },
]).execute()
const ownSeasons = await render('dashboard/seasons', 'en')
assert.match(visibleText(ownSeasons), /Rapeseed[\s\S]*\b1123\b/, 'seasons: 2000 of income less 877 of costs')
assert(ownSeasons.includes('Still needed: Seed, €/ha, Fertiliser, €/ha, Crop protection, €/ha, Machinery and fuel, €/ha'), 'seasons: says what a margin still needs')
assert(grantFarmTeamAccess({ farmId: Number(farm.id), email: 'night-watch@example.test', displayName: 'Contractor', role: 'contractor', invitedByUserId: Number(user.id) }).ok)
const contractorSeasons = await render('dashboard/seasons', 'en', watcherToken)
assert(contractorSeasons.includes('Rapeseed'), 'seasons: a contractor sees what grew')
assert(!/1123|2000|877|1998|Still needed|seasonsConsole\.(?:margin|income|costs|edit|add)/.test(contractorSeasons), 'seasons: but no money and no form')

// What a spray did: the survey it was planned from against the next flight of
// the same kind, per hectare flown, and nothing claimed when that is unclear.
// Working alone: the owner sees who is out and who is overdue, can say they
// are fine for themself only, and can end a colleague's timer. A night watch
// sees the list and has no button.
const { startLoneWorkerSession } = await import('../../app/Support/security/lone-worker-safety')
assert(!(await render('dashboard/security', 'en')).includes('{t:securityConsole.soloTitle}'), 'solo: no list while nobody works alone')
const solo = (workerId: string, locationLabel: string, minutesAgo: number) => startLoneWorkerSession({ farmId: Number(farm.id), workerId, taskType: 'remote_pasture_fencing', locationLabel, ropsAndPtoChecked: true, nowMs: Date.now() - minutesAgo * 60_000 })
assert(solo('console-farmer@example.test', 'Hill paddock', 5).ok && solo('colleague@example.test', 'Far wood', 90).ok)
const soloOwner = await render('dashboard/security', 'en')
const soloList = soloOwner.slice(soloOwner.indexOf('id="solo-title"'), soloOwner.indexOf('{t:securityConsole.modeSectionTitle}'))
assert(soloList.indexOf('Far wood') < soloList.indexOf('Hill paddock'), 'solo: the overdue worker comes first')
assert.equal(soloList.split('{t:securityConsole.soloLateAct}').length - 1, 1, 'solo: one of the two is overdue')
assert.equal(soloList.split('{t:securityConsole.soloCheckIn}').length - 1, 1, 'solo: nobody checks in for a colleague')
assert.equal(soloList.split('{t:securityConsole.soloEndOther}').length - 1, 1, 'solo: the owner can end a colleague\'s timer')
const soloWatch = await render('dashboard/security', 'en', watcherToken)
assert(soloWatch.includes('Far wood') && !/securityConsole\.solo(?:CheckIn|End)/.test(soloWatch), 'solo: a night watch sees who is out, without the buttons')

const { treatmentEffects } = await import('../../app/Support/agronomy/treatment-effect')
const sprayFarm = Number(farm.id)
const flight = async (flownAt: string, purpose: string, hectares: number, found: ['weed' | 'disease', number, 'open' | 'treated' | 'dismissed'][]) => {
  const mission = await db.insertInto('missions').values({ farm_id: sprayFarm, field_id: seasonField, purpose, status: 'complete', flown_at: flownAt, hectares_covered: hectares }).returning(['id']).executeTakeFirst()
  for (const [kind, area, status] of found)
    await db.insertInto('detections').values({ farm_id: sprayFarm, mission_id: Number(mission!.id), field_id: seasonField, kind, label: kind, area_m2: area, status, severity: 'low' }).execute()
  return Number(mission!.id)
}
const spray = async (mission: number, appliedAt: string, product: string, prefix = 'lock') => {
  const map = await db.insertInto('treatment_maps').values({ farm_id: sprayFarm, mission_id: mission, field_id: seasonField, product, format: 'isoxml', status: 'applied' }).returning(['id']).executeTakeFirst()
  await db.insertInto('confirmed_applications').values({ lockout_id: `${prefix}:${map!.id}`, farm_id: sprayFarm, field_id: seasonField, treatment_map_id: Number(map!.id), applied_at: appliedAt, recorded_at: appliedAt, operator_id: Number(user.id), evidence: '{}' }).execute()
}
const purpose = 'targeted-weed-control'
const survey1 = await flight('2025-04-01 06:00:00', purpose, 10, [['weed', 300, 'treated'], ['weed', 100, 'open'], ['weed', 500, 'dismissed']])
await spray(survey1, '2025-04-03T08:00:00.000Z', 'Compared Mix')
await spray(survey1, '2025-04-04T08:00:00.000Z', 'Nitrogen', 'N')
await flight('2025-04-10 06:00:00', 'field-mapping', 10, [['weed', 9000, 'open']])
const survey2 = await flight('2025-04-20 06:00:00', purpose, 5, [['weed', 50, 'open'], ['disease', 700, 'open']])
await spray(survey2, '2025-04-22T08:00:00.000Z', 'Early Mix')
await spray(survey2, '2025-04-25T08:00:00.000Z', 'Late Mix')
const effects = await treatmentEffects(sprayFarm, null)
assert.deepEqual(effects.map(e => [e.product, e.state, e.changePercent === null ? null : Math.round(e.changePercent)]), [['Late Mix', 'waiting', null], ['Early Mix', 'sprayed_again', null], ['Compared Mix', 'compared', -75]])
assert.deepEqual([effects[2]!.before.findings, effects[2]!.before.areaM2PerHa, effects[2]!.after?.findings, effects[2]!.after?.areaM2PerHa], [2, 40, 1, 10], 'dismissed findings, other kinds and other flights are left out')
assert.deepEqual(await treatmentEffects(sprayFarm, []), [])
assert.deepEqual(await treatmentEffects(sprayFarm + 1000, [seasonField]), [], 'another holding cannot ask for the field')
assert.match(visibleText(await render('dashboard/seasons', 'en')), /Compared Mix[\s\S]*Findings: 2, 40 m²\/ha[\s\S]*Findings: 1, 10 m²\/ha[\s\S]*-75 %/)

// Break-glass: a co-manager can ask, the owner sees who asks and can approve.
// The PIN forms: only the owner sets PINs, and the page never says whether a duress PIN exists.
assert(grantFarmTeamAccess({ farmId: Number(farm.id), email: 'night-watch@example.test', displayName: 'Night watch', role: 'co_manager', invitedByUserId: Number(user.id) }).ok)
const securityAs = async (as: string) => (await render('dashboard/security', 'en', as)).replace(/<script\b[\s\S]*?<\/script>/g, '')
const askForm = 'name="operation" value="request"'
const approveForm = 'name="operation" value="approve"'
const setPins = 'action="/api/security/pins"'
const keypad = 'action="/api/security/duress-check"'
assert((await securityAs(watcherToken)).includes(askForm), 'a co-manager can ask')
assert(!(await securityAs(token)).includes(askForm), 'the owner has nothing to ask for')
const asked = requestHoldingBreakGlass({ farmId: Number(farm.id), actorId: `user:${watcher.id}`, scope: 'legal_hold_release', reason: 'The insurer closed the case today.' })
assert(asked.ok)
const [ownerConsole, helperConsole] = [await securityAs(token), await securityAs(watcherToken)]
assert(ownerConsole.includes(approveForm) && ownerConsole.includes('Night watch, 15 minutes'), 'the owner sees who asks, for how long, and can approve')
assert(!helperConsole.includes(approveForm), 'the co-manager cannot approve')
assert(ownerConsole.includes(setPins) && !helperConsole.includes(setPins), 'only the owner sets PINs')
assert(!ownerConsole.includes(keypad), 'no keypad before there is a PIN')
setHoldingDuressPins(Number(farm.id), { primaryHash: hashSecurityPin('246810'), duressHash: null })
const plainConsole = await securityAs(token)
assert(plainConsole.includes(keypad), 'the keypad appears with the PIN')
setHoldingDuressPins(Number(farm.id), { primaryHash: hashSecurityPin('246810'), duressHash: hashSecurityPin('975310') })
const forms = (html: string) => html.slice(html.indexOf(keypad), html.indexOf(setPins) + 1500)
assert.equal(forms(await securityAs(token)), forms(plainConsole), 'a duress PIN changes nothing on the page')

console.log(JSON.stringify({ oracle: 'dashboard-pages-render', rendered }))
