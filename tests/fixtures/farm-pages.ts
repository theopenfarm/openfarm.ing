import assert from 'node:assert/strict'
import { Buffer } from 'node:buffer'
import { join } from 'node:path'
import process from 'node:process'
import { assignRole, createRole } from '@stacksjs/auth/rbac'
import { database, email as emailConfig } from '@stacksjs/config'
import { db } from '@stacksjs/database'
import { CaptureEmailDriver } from '@stacksjs/email'
import { resetRateLimiters } from '@stacksjs/router'
import { injectGlobalAutoImports } from '@stacksjs/server'
import { deliverFarmEmail } from '../../app/Mail/FarmEmails'
import { eraseAccount } from '../../app/Support/account-erasure/erase'
import { collectAccountExport } from '../../app/Support/account-export'
import { saveAccountPreferences } from '../../app/Support/account-preferences'
import { fileClaim, issueClaimCode, verifyClaim } from '../../app/Support/farms/claims'
import { listOwnerlessHoldings } from '../../app/Support/farms/community'
import { addDays, farmClock } from '../../app/Support/farms/hours'
import { moderationCount, moderationQueue } from '../../app/Support/farms/moderation'
import { publicFarmPage, readFarmSearch, searchFarms, upcomingEvents } from '../../app/Support/farms/profiles'
import { openQuestionsOf, questionsForFarm } from '../../app/Support/farms/questions'
import { reviewsOf } from '../../app/Support/farms/reviews'
import { visitSums } from '../../app/Support/farms/visits'
import { clearNotificationSnooze, setNotificationSnooze } from '../../app/Support/notifications/inbox'
import { grantFarmTeamAccess } from '../../app/Support/team/access'
import { fakePlaces, fakeTiles } from '../support/farm-maps'
import { holding, read, submit, visitor } from '../support/console-visitor'

/**
 * Public farm pages, end to end through the routes against a migrated
 * database: a farm's own page from draft to published, following, posts,
 * reviews and reports, a suggested farm that is claimed in each of the three
 * ways, and what is left when an account goes.
 */

const privateDatabase = process.env.DB_DATABASE_PATH
assert(privateDatabase, 'Private database path is required')
assert.equal(database.connections?.sqlite.database, privateDatabase, 'Private database admission')
assert.equal(emailConfig.default, 'capture', 'mail is captured, not sent')
await injectGlobalAutoImports()
// Neither addresses nor map tiles are asked for anywhere but here.
const geocoder = fakePlaces()
fakeTiles()

const jpeg = (padding = 32): string => {
  const notes = Buffer.from('Exif\0\0GPS 52.61 10.07')
  return Buffer.concat([Buffer.from([0xFF, 0xD8, 0xFF, 0xE1, 0, notes.length + 2]), notes, Buffer.from([0xFF, 0xDA, 0, 2]), Buffer.alloc(padding, 0x11), Buffer.from([0xFF, 0xD9])]).toString('base64url')
}
const where = (response: Response) => response.headers.get('location') ?? `status ${response.status}`
const json = async (response: Response) => await response.json() as Record<string, any>
const rows = async (table: string, sql = '1 = 1') => await db.unsafe<Record<string, unknown>>(`SELECT * FROM ${table} WHERE ${sql} ORDER BY id`)
const inbox = async (userId: number, type: string) => (await rows('notifications', `user_id = ${userId}`)).filter(row => row.type === type).map(row => JSON.parse(String(row.data)) as { title: string, body: string, href: string })

const owner = await visitor('owner@example.test', { name: 'Olga Owner' })
const manager = await visitor('manager@example.test', { name: 'Max Manager' })
const agronomist = await visitor('agronomist@example.test')
const guest = await visitor('guest@example.test', { name: 'Greta Guest' })
const stranger = await visitor('stranger@example.test', { name: 'Stefan Stranger' })
const unverified = await visitor('unverified@example.test', { verified: false })
const staff = await visitor('staff@example.test')
await createRole('admin')
await assignRole({ id: staff.id }, 'admin')
const farm = await holding(owner, 'Hof Grünwald', [{ name: 'Acker', hectares: 12 }])
for (const [person, role] of [[manager, 'co_manager'], [agronomist, 'agronomist']] as const)
  assert(grantFarmTeamAccess({ farmId: farm.id, email: person.email, displayName: role, role, fieldIds: null, invitedByUserId: owner.id }).ok)

// --- A farm makes its page. ---
const PAGE = `/dashboard/profile?farm=${farm.id}`
const edit = (path: string, values: Record<string, string | number>, token = owner.token) => submit(`/api/dashboard/profile${path}`, { farm_id: farm.id, ...values }, { token })

assert.equal(where(await submit('/api/dashboard/profile/start', { farm_id: farm.id })), `/login?next=${encodeURIComponent(PAGE)}`, 'signed out: to the sign-in and back')
for (const outsider of [guest, agronomist, staff])
  assert.equal(where(await edit('/start', {}, outsider.token)), '/dashboard?e=noholding', `${outsider.email} cannot start the page`)
assert.equal((await rows('farm_profiles')).length, 0)
assert.equal(where(await edit('/start', {})), `${PAGE}&ok=started`)
assert.equal(where(await edit('/start', {})), `${PAGE}&ok=started`, 'starting again changes nothing')
const [draft] = await rows('farm_profiles')
assert.deepEqual([draft!.slug, draft!.status, draft!.name, draft!.region, draft!.email], ['hof-gruenwald', 'draft', 'Hof Grünwald', 'Bavaria', null], 'only the name and the region are taken over')
assert.equal((await read('/api/farm-profiles/hof-gruenwald')).status, 404, 'a draft is nobody else\'s to see')

assert.equal(where(await edit('/publish', { published: 1 })), `${PAGE}&e=incomplete`, 'an empty page stays offline')
assert.equal(where(await edit('', { section: 'basics', name: 'Hof Grünwald', tagline: 'Eggs & apples <b>', about: 'We keep hens. {t:nav.trees}', hectares: '12,5' }, manager.token)), `${PAGE}&ok=saved#basics`, 'a co-manager edits it')
assert.equal(where(await edit('', { section: 'contact', region: 'Bayern', town: 'Aying', email: 'info@gruenwald.example', website: 'gruenwald.example', instagram: '@gruenwald' })), `${PAGE}&ok=saved#contact`)
assert.equal(where(await edit('', { section: 'contact', website: 'javascript:alert(1)' })), `${PAGE}&e=website#contact`)
assert.equal(where(await edit('', { section: 'offer', practice_organic: 1, offer_farm_shop: 1, offer_box: 1, products: 'Eggs, Apples, eggs' })), `${PAGE}&ok=saved#offer`)
assert.equal(where(await edit('', { section: 'hours', day_4: '9-12, 14-18' })), `${PAGE}&ok=saved#hours`)
assert.equal(where(await edit('', { section: 'nonsense' })), `${PAGE}&e=section`)
assert.equal(where(await edit('/publish', { published: 1 })), `${PAGE}&ok=published`)

const shown = (await json(await read('/api/farm-profiles/hof-gruenwald'))).farm
assert.equal(shown.town, 'Aying', 'saving one section leaves the others alone')
assert.deepEqual([shown.practices, shown.offers, shown.products], [['organic'], ['farm_shop', 'box'], ['Eggs', 'Apples']])
assert.deepEqual(shown.hours[4], [['09:00', '12:00'], ['14:00', '18:00']])
assert(!shown.about.includes('{t:'), 'a placeholder in the text is not one any more')
for (const secret of ['farmId', 'id', 'suggestedBy', 'source', 'status', 'verifiedVia'])
  assert(!(secret in shown), `${secret} is not public`)

// Pictures: cleaned, served to everybody once online, and one cover at a time.
assert.equal(where(await edit('/photos', { kind: 'cover', photo: jpeg(), caption: 'The yard' })), `${PAGE}&ok=photo_added#photos`)
const [firstCover] = await rows('farm_photos')
assert.equal(where(await edit('/photos', { kind: 'cover', photo: jpeg(64), caption: 'The yard again' })), `${PAGE}&ok=photo_added#photos`)
assert.equal(where(await edit('/photos', { kind: 'gallery', photo: 'bm90LWEtcGhvdG8' })), `${PAGE}&e=photo#photos`)
const [cover, ...others] = await rows('farm_photos')
assert.equal(others.length, 0, 'a new cover takes the old one\'s place')
const picture = await read(`/api/farm-profiles/hof-gruenwald/photos/${Number(cover!.id)}`)
assert.deepEqual([picture.status, picture.headers.get('content-type'), picture.headers.get('x-content-type-options')], [200, 'image/jpeg', 'nosniff'])
assert(!Buffer.from(await picture.arrayBuffer()).includes('GPS'), 'where it was taken is gone')
// This one is no real picture, so there is nothing to make smaller and it is sent whole.
assert.deepEqual([(await read(`/api/farm-profiles/hof-gruenwald/photos/${Number(cover!.id)}?width=320`)).headers.get('content-type')], ['image/jpeg'])
assert.equal((await read(`/api/farm-profiles/hof-gruenwald/photos/${Number(firstCover!.id)}`)).status, 404)
for (let i = 0; i < 12; i++)
  await edit('/photos', { kind: 'gallery', photo: jpeg(i + 1) })
assert.equal(where(await edit('/photos', { kind: 'gallery', photo: jpeg(99) })), `${PAGE}&e=gallery_full#photos`)
// A real one, whole and in a small width. Any other width is the whole picture too.
const landscape = Buffer.from(await Bun.file('public/images/photos/drone-over-wheat.jpg').bytes()).toString('base64url')
await edit(`/photos/${Number((await rows('farm_photos', 'kind = \'gallery\''))[11]!.id)}`, { remove: 1 })
assert.equal(where(await edit('/photos', { kind: 'gallery', photo: landscape, caption: 'Wheat' })), `${PAGE}&ok=photo_added#photos`)
const wheat = `/api/farm-profiles/hof-gruenwald/photos/${Number((await rows('farm_photos', 'kind = \'gallery\' AND caption = \'Wheat\''))[0]!.id)}`
const [wholeWheat, smallWheat, oddWheat] = await Promise.all([read(wheat), read(`${wheat}?width=320`), read(`${wheat}?width=321`)])
assert.deepEqual([smallWheat.status, smallWheat.headers.get('content-type'), smallWheat.headers.get('x-content-type-options'), smallWheat.headers.get('cache-control')], [200, 'image/webp', 'nosniff', 'public, max-age=3600'])
const [wholeSize, smallSize, oddSize] = await Promise.all([wholeWheat, smallWheat, oddWheat].map(async answer => (await answer.arrayBuffer()).byteLength))
assert(smallSize! * 10 < wholeSize!, `the small one is light: ${smallSize} of ${wholeSize} bytes`)
assert.equal(oddSize, wholeSize)
await db.updateTable('farm_photos').set({ hidden_at: new Date().toISOString() }).where('caption', '=', 'Wheat').execute()
assert.deepEqual([(await read(`${wheat}?width=320`)).status, (await read(`${wheat}?width=320`, guest.token)).status, (await read(`${wheat}?width=320`, owner.token)).status], [404, 404, 200], 'taken down in every size, also when it was already made')
await db.updateTable('farm_photos').set({ hidden_at: null }).where('caption', '=', 'Wheat').execute()
const galleryPhoto = (await rows('farm_photos', 'kind = \'gallery\''))[0]!
assert.equal(where(await edit(`/photos/${Number(galleryPhoto.id)}`, { caption: 'Hens' })), `${PAGE}&ok=photo_saved#photos`)
assert.equal(where(await edit(`/photos/${Number(galleryPhoto.id)}`, { remove: 1 })), `${PAGE}&ok=photo_removed#photos`)

// --- People follow it and hear about posts. ---
const FARM = '/farms/hof-gruenwald'
const act = (path: string, values: Record<string, string | number>, person = guest) => submit(`/api/farm-profiles/hof-gruenwald${path}`, values, { token: person.token })
assert.equal(where(await submit('/api/farm-profiles/hof-gruenwald/follow', {})), `/login?next=${encodeURIComponent(FARM)}`)
assert.equal(where(await act('/follow', {})), `${FARM}?ok=followed`)
assert.equal(where(await act('/follow', {})), `${FARM}?ok=followed`)
await act('/follow', {}, stranger)
assert.equal((await rows('farm_follows')).length, 2, 'following twice is following once')
assert.equal(where(await act('/follow', { following: 0 }, stranger)), `${FARM}?ok=unfollowed`)

assert.equal(where(await edit('/posts', { kind: 'event', title: 'Open day', body: 'Come and see the hens.' })), `${PAGE}&e=post#posts`, 'an event needs its day')
assert.equal(where(await edit('/posts', { kind: 'event', title: 'Open day', body: 'Come and see the hens.', happens_on: '2027-05-01', photo: jpeg(), caption: 'Hens' })), `${PAGE}&ok=posted#posts`)
const [openDay] = await rows('farm_posts')
assert.deepEqual((await inbox(guest.id, 'farm.post')).map(item => [item.title, item.body, item.href]), [['News from Hof Grünwald', 'Open day', `${FARM}#post-${Number(openDay!.id)}`]])
assert.equal((await inbox(stranger.id, 'farm.post')).length, 0, 'not after unfollowing')
const feed = await (await read('/api/farm-profiles/hof-gruenwald/updates.xml')).text()
assert(feed.includes('<title>Open day</title>') && feed.includes('Hof Grünwald') && !feed.includes('<b>'))
for (let i = 0; i < 5; i++)
  await edit('/posts', { kind: 'news', title: `Post ${i}`, body: 'Something new.' })
assert.equal(where(await edit('/posts', { kind: 'news', title: 'One more', body: 'Something new.' })), `${PAGE}&e=too_many#posts`)
assert.equal(where(await edit(`/posts/${Number(openDay!.id)}/remove`, {})), `${PAGE}&ok=post_removed#posts`)
assert.equal((await rows('farm_photos', 'kind = \'post\'')).length, 0, 'the picture goes with its post')

// Events that are still to come, also as a calendar file.
resetRateLimiters()
const inDays = (days: number) => addDays(farmClock(new Date()).date, days)
assert.equal(where(await edit('/posts', { kind: 'event', title: 'Too late', body: 'It ends before it begins.', happens_on: inDays(30), starts_at: '16:00', ends_at: '10:00' })), `${PAGE}&e=post#posts`)
await db.updateTable('farm_posts').set({ created_at: '2026-01-01T00:00:00.000Z' }).where('farm_profile_id', '=', Number(draft!.id)).execute()
for (const [title, days] of [['Harvest feast', 40], ['Barn dance', 20], ['Long ago', -3]] as const)
  assert.equal(where(await edit('/posts', { kind: 'event', title, body: 'Come along.', happens_on: inDays(days), starts_at: '10:00', ends_at: '16:00' })), `${PAGE}&ok=posted#posts`)
const coming = (await json(await read('/api/farm-profiles/hof-gruenwald'))).farm.events as Record<string, any>[]
assert.deepEqual(coming.map(event => [event.title, event.startsAt, event.endsAt]), [['Barn dance', '10:00', '16:00'], ['Harvest feast', '10:00', '16:00']], 'the next one first, and none that is over')
assert.deepEqual((await upcomingEvents(null, 5)).map(event => event.title), ['Barn dance', 'Harvest feast'])
const calendar = await read('/api/farm-profiles/hof-gruenwald/events.ics')
const calendarText = await calendar.text()
assert.deepEqual([calendar.headers.get('content-type'), calendarText.split('BEGIN:VEVENT').length - 1, calendarText.includes('Long ago')], ['text/calendar; charset=utf-8', 2, false])
const dance = await (await read(`/api/farm-profiles/hof-gruenwald/events.ics?post=${coming[0]!.id}`)).text()
assert(dance.includes('Barn dance') && !dance.includes('Harvest feast'))
for (const missing of ['/api/farm-profiles/hof-gruenwald/events.ics?post=9999', '/api/farm-profiles/hof-gruenwald/events.ics?post=x', '/api/farm-profiles/nowhere/events.ics', '/api/farm-profiles/nowhere/share.jpg'])
  assert.equal((await read(missing)).status, 404, missing)

// Days that differ from the usual week.
assert.equal(where(await edit('', { section: 'hours', day_4: '9-12, 14-18', special_0_from: inDays(5), special_0_until: inDays(1) })), `${PAGE}&e=special#hours`)
assert.equal(where(await edit('', { section: 'hours', day_4: '9-12, 14-18', special_0_from: inDays(-1), special_0_until: inDays(3), special_0_note: 'Holiday' })), `${PAGE}&ok=saved#hours`)
const holiday = (await publicFarmPage('hof-gruenwald'))!
assert.deepEqual(holiday.specialDays, [{ from: inDays(-1), until: inDays(3), hours: [], note: 'Holiday' }])
assert.equal((await searchFarms({ open: true })).total, 0, 'closed for the holiday, whatever weekday this runs on')
assert.equal(where(await edit('', { section: 'hours', day_4: '9-12, 14-18', special_0_from: inDays(0), special_0_hours: '0-24' })), `${PAGE}&ok=saved#hours`)
assert.equal((await searchFarms({ open: true })).total, 1)
assert.equal(where(await edit('', { section: 'hours', day_4: '9-12, 14-18' })), `${PAGE}&ok=saved#hours`)
assert.equal((await publicFarmPage('hof-gruenwald'))!.specialDays.length, 1, 'an app that knows only the usual week leaves them alone')
await edit('', { section: 'hours', day_4: '9-12, 14-18', special_0_from: '' })
assert.deepEqual((await publicFarmPage('hof-gruenwald'))!.specialDays, [])

// The picture that goes with a link: the cover, as JPEG and light.
assert.equal(where(await edit('/photos', { kind: 'cover', photo: landscape, caption: 'The yard' })), `${PAGE}&ok=photo_added#photos`)
const shared = await read('/api/farm-profiles/hof-gruenwald/share.jpg')
const sharedBytes = new Uint8Array(await shared.arrayBuffer())
assert.deepEqual([shared.status, shared.headers.get('content-type'), sharedBytes[0], sharedBytes[1]], [200, 'image/jpeg', 0xFF, 0xD8])
assert(sharedBytes.length <= Buffer.from(landscape, 'base64url').length, `${sharedBytes.length} bytes`)

// --- Questions: between the two of them until the farm answers. ---
const ask = (body: string, person = guest) => act('/questions', { body }, person)
assert.equal(where(await submit('/api/farm-profiles/hof-gruenwald/questions', { body: 'Do you deliver to Munich?' })), `/login?next=${encodeURIComponent(`${FARM}#ask`)}`)
assert.equal(where(await ask('Do you deliver to Munich?', unverified)), `${FARM}?e=verify#ask`)
for (const insider of [owner, manager, agronomist])
  assert.equal(where(await ask('Do we deliver to Munich?', insider)), `${FARM}?e=question_own#ask`)
assert.equal(where(await ask('Hm?')), `${FARM}?e=question_invalid#ask`)
/** The emails since the last look: who got one, and what it says. */
const mailed = () => {
  const messages = (CaptureEmailDriver.all() as any[]).map(item => item.message ?? item)
  CaptureEmailDriver.clear()
  return messages.map(({ to, subject, html, text }) => ({ to: [to].flat().map((address: any) => String(address.address ?? address)).join(), subject: String(subject), html: String(html), text: String(text) })).sort((a, b) => a.to.localeCompare(b.to))
}
await saveAccountPreferences(manager.id, { locale: 'de' })
mailed()
for (let i = 0; i < 2; i++)
  assert.equal(where(await ask('Do you deliver to Munich?')), `${FARM}?ok=asked#questions`)
const [toManager, toOwner, ...toNobodyElse] = mailed()
assert.deepEqual([toManager?.to, toOwner?.to, toNobodyElse.length], [manager.email, owner.email, 0], 'one email each for those who run the page')
assert.deepEqual([toManager!.subject, toOwner!.subject], ['Eine Frage an Hof Grünwald', 'A question for Hof Grünwald'], 'each in their own language')
for (const { html, text } of [toManager!, toOwner!]) {
  assert(html.includes('Do you deliver to Munich?') && text.includes('Do you deliver to Munich?') && html.includes('Greta G.'))
  assert(!`${html}${text}`.includes('Guest') && !`${html}${text}`.includes(guest.email), 'who asks is named as in the editor, no further')
  assert(html.includes(`/dashboard/profile?farm=${farm.id}#questions`) && html.includes('/dashboard/notifications#channels'), 'where to answer, and where to turn it off')
}
assert.equal((await rows('farm_questions')).length, 1, 'sent twice, asked once')
assert.deepEqual([(await inbox(owner.id, 'farm.question')).length, (await inbox(manager.id, 'farm.question')).length, (await inbox(agronomist.id, 'farm.question')).length], [1, 1, 0])
// Turned off means no email, and still a notice on the site.
const everyChannel = Object.fromEntries(['findings', 'security', 'herding', 'weather', 'operations'].flatMap(category => ['in_app', 'email', 'push'].map(channel => [`pref_${category}_${channel}`, '1'])))
const { pref_operations_email: _off, ...withoutEmail } = everyChannel
assert.match(where(await submit('/api/notifications/preferences', withoutEmail, { token: manager.token })), /ok=prefs_saved/)
await ask('Can we bring our dog?')
assert.deepEqual(mailed().map(message => message.to), [owner.email])
assert.equal((await inbox(manager.id, 'farm.question')).length, 2)
// Snoozed, it waits in the queue until that ends, and nobody waits for it.
setNotificationSnooze(owner.id, 60)
const queueDriver = process.env.QUEUE_DRIVER
process.env.QUEUE_DRIVER = 'database'
await ask('Is there a playground?')
if (queueDriver === undefined)
  delete process.env.QUEUE_DRIVER
else
  process.env.QUEUE_DRIVER = queueDriver
const held = (await rows('jobs')).filter(row => String(row.payload).includes('SendFarmEmail'))
assert.equal(held.length, 1, 'only for the one who wants emails')
const heldFor = Number(held[0]!.available_at) - Date.now() / 1000
assert(heldFor > 3500 && heldFor <= 3601, `it waits ${heldFor} seconds`)
await db.deleteFrom('jobs').where('id', '=', Number(held[0]!.id)).execute()
assert.deepEqual(mailed(), [])
const playground = Number((await rows('farm_questions')).at(-1)!.id)
const emailAbout = async (questionId: number, person = owner) => {
  await deliverFarmEmail({ kind: 'question', questionId, userId: person.id })
  return mailed().length
}
assert.equal(await emailAbout(playground), 0, 'still snoozed')
clearNotificationSnooze(owner.id)
assert.equal(await emailAbout(playground), 1)
for (const person of [manager, agronomist, guest])
  assert.equal(await emailAbout(playground, person), 0, `${person.email}: turned off, or not theirs to answer`)
await submit('/api/notifications/preferences', everyChannel, { token: manager.token })
assert.equal(await emailAbout(playground, manager), 1, 'turned on again')
await db.updateTable('users').set({ email_verified_at: null }).where('id', '=', owner.id).execute()
assert.equal(await emailAbout(playground), 0, 'not to an address nobody has confirmed')
await db.updateTable('users').set({ email_verified_at: new Date().toISOString() }).where('id', '=', owner.id).execute()
await saveAccountPreferences(manager.id, { locale: 'en' })
assert.equal(where(await ask('And a fourth question?')), `${FARM}?e=question_waiting#ask`)
const asked = (await rows('farm_questions')).map(row => Number(row.id))
const publicJson = async () => JSON.stringify(await json(await read('/api/farm-profiles/hof-gruenwald')))
assert(!(await publicJson()).includes('Munich'), 'nobody reads what the farm has not answered')
const respond = (id: number, values: Record<string, string | number>, person = owner) => edit(`/questions/${id}/answer`, values, person.token)
assert.equal(where(await respond(asked[0]!, { answer: 'Yes' }, guest)), '/dashboard?e=noholding')
assert.equal(where(await respond(asked[0]!, { answer: '  ' })), `${PAGE}&e=answer#questions`)
assert.equal(where(await respond(9999, { answer: 'Yes' })), `${PAGE}&e=gone#questions`)
mailed()
await saveAccountPreferences(guest.id, { locale: 'nl' })
assert.equal(where(await respond(asked[0]!, { answer: 'Yes, on Fridays.' })), `${PAGE}&ok=answered#questions`)
const [toGuest, ...nobodyElse] = mailed()
assert.deepEqual([toGuest?.to, nobodyElse.length, toGuest?.subject], [guest.email, 0, 'Hof Grünwald heeft uw vraag beantwoord'], 'who asked hears the answer, in their language')
assert(toGuest!.text.includes('Do you deliver to Munich?') && toGuest!.html.includes('Yes, on Fridays.') && toGuest!.html.includes(`/nl${FARM}#question-${asked[0]}`))
const emailAnswer = async (person = guest) => {
  await deliverFarmEmail({ kind: 'answer', questionId: asked[0]!, userId: person.id })
  return mailed().length
}
assert.deepEqual([await emailAnswer(), await emailAnswer(stranger)], [1, 0], 'only to whoever asked')
await submit('/api/notifications/preferences', withoutEmail, { token: guest.token })
assert.equal(await emailAnswer(), 0, 'turned off')
await submit('/api/notifications/preferences', everyChannel, { token: guest.token })
await db.updateTable('users').set({ email_verified_at: null }).where('id', '=', guest.id).execute()
assert.equal(await emailAnswer(), 0, 'not to an address nobody has confirmed')
await db.updateTable('users').set({ email_verified_at: new Date().toISOString() }).where('id', '=', guest.id).execute()
await saveAccountPreferences(guest.id, { locale: 'en' })
const answeredJson = await publicJson()
assert(answeredJson.includes('Munich') && answeredJson.includes('on Fridays') && !answeredJson.includes('Greta'), 'answered, everybody reads both, and not who asked')
await respond(asked[0]!, { answer: 'Yes, on Fridays and Saturdays.' }, manager)
assert.equal((await inbox(guest.id, 'farm.answer')).length, 1, 'told once, also when the answer changes')
assert.deepEqual(mailed(), [], 'and emailed once')
assert.equal(where(await respond(asked[1]!, { dismiss: 1 })), `${PAGE}&ok=question_dismissed#questions`)
assert.equal(where(await respond(asked[1]!, { answer: 'After all, yes.' })), `${PAGE}&e=gone#questions`)
assert.deepEqual([(await questionsForFarm(Number(draft!.id))).open.length, (await openQuestionsOf(Number(draft!.id), guest.id)).length], [1, 2], 'who asked is not told that it was put aside')
assert.equal(where(await act(`/questions/${asked[2]}/remove`, {}, stranger)), `${FARM}?e=unavailable#questions`, 'only one\'s own')
assert.equal(where(await act(`/questions/${asked[2]}/remove`, {})), `${FARM}?ok=question_removed#questions`)
assert.equal((await rows('farm_questions')).length, 2)
mailed()
for (const id of asked)
  assert.equal(await emailAbout(id), 0, 'answered, put aside or taken back: nothing left to ask')

// --- How often the page is looked at: sums, without the farm's own people. ---
const look = (what: string, token?: string) => submit('/api/farm-profiles/hof-gruenwald/visits', { what }, token ? { token } : {})
for (const [what, token] of [['view'], ['view', guest.token], ['view', owner.token], ['view', agronomist.token], ['directions'], ['contact'], ['link'], ['nonsense'], ['constructor']] as [string, string?][])
  assert.equal((await look(what, token)).status, 204)
assert.equal((await submit('/api/farm-profiles/nowhere/visits', { what: 'view' })).status, 204)
assert.deepEqual((await visitSums(Number(draft!.id))).now, { views: 2, directions: 1, contacts: 1, links: 1 })
assert.deepEqual((await visitSums(Number(draft!.id), new Date(Date.now() + 30 * 86_400_000))), { now: { views: 0, directions: 0, contacts: 0, links: 0 }, before: { views: 2, directions: 1, contacts: 1, links: 1 } })
assert.equal((await rows('farm_page_days')).length, 1, 'one row a day and nothing about who came')

const qr = await read('/api/farm-profiles/hof-gruenwald/qr.svg')
const qrText = await qr.text()
assert(qr.headers.get('content-type')?.startsWith('image/svg+xml') && qrText.includes('https://openfarm.ing/farms/hof-gruenwald') && !qrText.includes('Two-factor'))

// --- Reviews. ---
assert.equal(where(await act('/reviews', { rating: 5, body: 'Lovely farm shop and friendly people.' }, unverified)), `${FARM}?e=verify`)
for (const insider of [owner, manager, agronomist])
  assert.equal(where(await act('/reviews', { rating: 5, body: 'The best farm in the world.' }, insider)), `${FARM}?e=review_own#write`)
for (const bad of [{ rating: 6, body: 'More than five stars.' }, { rating: 0, body: 'Less than one star.' }, { rating: 4, body: 'Short' }])
  assert.equal(where(await act('/reviews', bad)), `${FARM}?e=review_invalid#write`)
assert.equal(where(await act('/reviews', { rating: 4, body: 'Lovely farm shop and friendly people.' })), `${FARM}?ok=reviewed#reviews`)
assert.deepEqual((await inbox(owner.id, 'farm.review')).map(item => item.body), ['Greta G. gave 4 of 5 stars.'])
assert.equal((await inbox(manager.id, 'farm.review')).length, 1)
assert.equal((await inbox(agronomist.id, 'farm.review')).length, 0)
const [review] = await rows('farm_reviews')
assert.equal(where(await edit(`/reviews/${Number(review!.id)}/reply`, { reply: 'Thank you, Greta!' })), `${PAGE}&ok=replied#reviews`)
assert.equal((await inbox(guest.id, 'farm.review_reply')).length, 1)
let page = await publicFarmPage('hof-gruenwald')
assert.deepEqual([page!.rating, page!.reviewCount, page!.reviews.reviews[0]!.person, page!.reviews.reviews[0]!.reply, page!.reviews.reviews[0]!.adopter], [4, 1, 'Greta G.', 'Thank you, Greta!', false])
await act('/reviews', { rating: 2, body: 'The second visit was a disappointment.' })
page = await publicFarmPage('hof-gruenwald')
assert.deepEqual([page!.reviewCount, page!.rating, page!.reviews.reviews[0]!.reply], [1, 2, ''], 'one review per person, and no answer to words that are gone')

// --- Products, each with its own reviews. ---
resetRateLimiters()
const goods = (values: Record<string, string | number>, person = owner) => edit('/products', values, person.token)
assert.equal(where(await goods({ name: 'Eggs' }, guest)), '/dashboard?e=noholding')
assert.equal(where(await goods({ name: 'E' })), `${PAGE}&e=product_name#products`)
assert.equal(where(await goods({ name: 'Eggs', price: 'cheap' })), `${PAGE}&e=price#products`)
assert.equal(where(await goods({ name: 'Eggs', photo: 'bm90LWEtcGhvdG8' })), `${PAGE}&e=photo#products`)
assert.equal(where(await goods({ name: 'Eggs <b>', category: 'eggs', price: '3,50', unit: '10 eggs', description: 'From mobile coops.', photo: jpeg(7) }, manager)), `${PAGE}&ok=product_added#products`)
assert.equal(where(await goods({ name: 'Apple juice', category: 'drinks', month_9: 1, month_10: 1, availability: 'soon' })), `${PAGE}&ok=product_added#products`)
const [eggs, juice] = await rows('farm_products')
const EGGS = Number(eggs!.id)
assert.equal(where(await goods({ product_id: 9999, name: 'Nothing' })), `${PAGE}&e=gone#products`)
let sold = (await json(await read('/api/farm-profiles/hof-gruenwald'))).farm.catalog as Record<string, any>[]
assert.deepEqual(sold.map(item => [item.name, item.category, item.priceCents ?? null, item.availability]), [['Eggs <b>', 'eggs', 350, 'available'], ['Apple juice', 'drinks', null, 'soon']])
assert.deepEqual(sold[1]!.season, [9, 10])
const [eggPhoto] = await rows('farm_photos', 'kind = \'product\'')
assert.equal((await read(`/api/farm-profiles/hof-gruenwald/photos/${Number(eggPhoto!.id)}`)).status, 200)
assert.equal(where(await edit(`/photos/${Number(eggPhoto!.id)}`, { remove: 1 })), `${PAGE}&e=gone#photos`, 'a product\'s picture is changed with the product')

const aboutEggs = `${FARM}?about=${EGGS}`
assert.equal(where(await act('/reviews', { product_id: 'abc', rating: 5, body: 'Which product is this about?' })), `${FARM}?e=review_invalid#write`)
assert.equal(where(await act('/reviews', { product_id: 9999, rating: 5, body: 'A product that is not there.' })), `${FARM}?about=9999&e=review_invalid#write`)
assert.equal(where(await act('/reviews', { product_id: EGGS, rating: 5, body: 'The yolks are properly orange.', photo: jpeg(20) })), `${aboutEggs}&ok=reviewed#reviews`)
assert.equal(where(await act('/reviews', { product_id: EGGS, rating: 3, body: 'Good, but often sold out by noon.' }, stranger)), `${aboutEggs}&ok=reviewed#reviews`)
assert.deepEqual((await inbox(owner.id, 'farm.review')).map(item => item.body).slice(-2), ['Greta G. gave Eggs <b> 5 of 5 stars.', 'Stefan S. gave Eggs <b> 3 of 5 stars.'])
page = await publicFarmPage('hof-gruenwald')
assert.deepEqual([page!.rating, page!.reviewCount, page!.reviews.all, page!.reviews.breakdown], [2, 1, 3, [0, 0, 0, 1, 0]], 'stars for the eggs are not stars for the farm')
assert.deepEqual([page!.catalog[0]!.rating, page!.catalog[0]!.reviewCount], [4, 2])

// Sorting, narrowing and voting.
const found = async (query: Parameters<typeof reviewsOf>[1]) => (await publicFarmPage('hof-gruenwald', query))!.reviews.reviews.map(item => item.rating)
assert.deepEqual(await found({ sort: 'highest' }), [5, 3, 2])
assert.deepEqual(await found({ sort: 'lowest' }), [2, 3, 5])
assert.deepEqual(await found({ product: 0 }), [2])
assert.deepEqual(await found({ stars: 3 }), [3])
assert.deepEqual(await found({ words: 'sold out' }), [3])
assert.deepEqual(await found({ words: '%' }), [], 'a percent sign is a percent sign')
const eggReviews = await rows('farm_reviews', `farm_product_id = ${EGGS}`)
const [gretas, stefans] = eggReviews.map(row => Number(row.id))
assert.equal(where(await act(`/reviews/${gretas}/helpful`, {})), `${FARM}?e=helpful_own#review-${gretas}`)
assert.equal(where(await submit(`/api/farm-profiles/hof-gruenwald/reviews/${gretas}/helpful`, {}, { token: owner.token })), `${FARM}?e=helpful_own#review-${gretas}`)
for (let i = 0; i < 2; i++)
  assert.equal(where(await act(`/reviews/${stefans}/helpful`, {})), `${FARM}?ok=helpful#review-${stefans}`)
assert.equal((await rows('farm_review_votes')).length, 1, 'one vote per person')
assert.deepEqual(await found({ sort: 'helpful', product: EGGS }), [3, 5])
assert.equal(where(await act(`/reviews/${stefans}/helpful`, { helpful: 0 })), `${FARM}?ok=unhelpful#review-${stefans}`)
assert.equal((await rows('farm_review_votes')).length, 0)
await act(`/reviews/${stefans}/helpful`, {})
await act('/reviews', { product_id: EGGS, rating: 4, body: 'They now bring more eggs at noon.' }, stranger)
assert.equal((await rows('farm_review_votes')).length, 0, 'a vote was for other words')

// Four pictures in a review and no more; each can go again.
resetRateLimiters()
for (let i = 0; i < 3; i++)
  assert.equal(where(await act('/reviews', { product_id: EGGS, rating: 5, body: 'The yolks are properly orange.', photo: jpeg(30 + i) })), `${aboutEggs}&ok=reviewed#reviews`)
assert.equal(where(await act('/reviews', { product_id: EGGS, rating: 5, body: 'The yolks are properly orange.', photo: jpeg(40) })), `${aboutEggs}&e=review_photo_full#write`)
assert.equal(where(await act('/reviews', { product_id: EGGS, rating: 5, body: 'The yolks are properly orange.', photo: 'bm90LWEtcGhvdG8' })), `${aboutEggs}&e=review_photo#write`)
const pictures = await rows('farm_photos', 'kind = \'review\'')
assert.equal(pictures.length, 4)
assert.equal(where(await act('/reviews', { product_id: EGGS, rating: 5, body: 'The yolks are properly orange.', [`remove_photo_${Number(pictures[0]!.id)}`]: 1 })), `${aboutEggs}&ok=reviewed#reviews`)
await act('/reviews', { product_id: EGGS, rating: 4, body: 'They now bring more eggs at noon.', [`remove_photo_${Number(pictures[1]!.id)}`]: 1 }, stranger)
assert.equal((await rows('farm_photos', 'kind = \'review\'')).length, 3, 'nobody removes somebody else\'s picture')
assert.equal(where(await edit(`/photos/${Number(pictures[1]!.id)}`, { remove: 1 })), `${PAGE}&e=gone#photos`, 'nor does the farm')

// A product that goes keeps its reviews; one nobody reviewed is gone.
assert.equal(where(await edit(`/products/${Number(juice!.id)}/remove`, {})), `${PAGE}&ok=product_removed#products`)
assert.equal(where(await edit(`/products/${EGGS}/remove`, {})), `${PAGE}&ok=product_removed#products`)
assert.equal(where(await edit(`/products/${EGGS}/remove`, {})), `${PAGE}&e=gone#products`)
assert.deepEqual((await rows('farm_products')).map(row => Number(row.id)), [EGGS])
assert.equal((await rows('farm_photos', 'kind = \'product\'')).length, 0)
page = await publicFarmPage('hof-gruenwald')
assert.deepEqual([page!.catalog.length, page!.reviews.all, page!.reviews.reviews.find(item => item.id === gretas)?.product], [0, 3, { id: EGGS, name: 'Eggs <b>', listed: false }], 'a bad review cannot be removed with its product')
assert.equal(where(await act('/reviews', { product_id: EGGS, rating: 1, body: 'I never reviewed it before.' }, staff)), `${aboutEggs}&e=review_invalid#write`)
await goods({ name: 'Honey', category: 'honey', price: '6.80', unit: '500 g' })
const HONEY = Number((await rows('farm_products', 'name = \'Honey\''))[0]!.id)
await act('/reviews', { product_id: HONEY, rating: 5, body: 'Tastes of lime trees and summer.' })
assert.equal(where(await act('/reviews/remove', { product_id: HONEY })), `${FARM}?ok=review_removed#reviews`)
assert.equal((await rows('farm_reviews', `farm_product_id = ${HONEY}`)).length, 0)

// --- On the map: as exactly as the farm wants, and no more than that anywhere. ---
resetRateLimiters()
const locate = (values: Record<string, string | number>) => edit('/location', values)
assert.equal(where(await submit('/api/dashboard/profile/location', { farm_id: farm.id, action: 'save', latitude: 1, longitude: 1 }, { token: guest.token })), '/dashboard?e=noholding')
assert.equal(where(await locate({ action: 'save' })), `${PAGE}&e=position#map`)
assert.equal(where(await locate({ action: 'save', latitude: '95', longitude: '11' })), `${PAGE}&e=position#map`)
assert.equal(where(await locate({ action: 'find' })), `${PAGE}&ok=located_town#map`, 'only the town is known')
await edit('', { section: 'contact', region: 'Bayern', town: 'Nirgends', email: 'info@gruenwald.example', website: 'gruenwald.example' })
assert.equal(where(await locate({ action: 'find' })), `${PAGE}&e=address_unknown#map`)
await edit('', { section: 'contact', region: 'Bayern', town: 'Aying', street: 'Am Anger 4', postal_code: '85653', email: 'info@gruenwald.example', website: 'gruenwald.example', instagram: '@gruenwald' })
assert.equal(where(await locate({ action: 'find' })), `${PAGE}&ok=located#map`)
assert(geocoder.calls.every(call => !JSON.stringify(call.input).includes('Hof Grünwald')), 'the search is told the address and not whose it is')
assert.equal(where(await locate({ action: 'save', latitude: '47,97123', longitude: '11.78456', precision: 'area' })), `${PAGE}&ok=location_saved#map`)
const everywhere = async () => {
  const answers = await Promise.all(['/api/farm-profiles', '/api/farm-profiles/hof-gruenwald', '/api/farm-profiles/hof-gruenwald/map.svg', '/api/farm-map/overview.svg', '/api/farm-profiles/hof-gruenwald/cover.svg', '/api/farm-profiles/hof-gruenwald/updates.xml'].map(path => read(path)))
  assert(answers.every(answer => answer.status === 200), answers.map(answer => answer.status).join())
  return (await Promise.all(answers.map(answer => answer.text()))).join('\n') + JSON.stringify([await publicFarmPage('hof-gruenwald'), (await searchFarms()).places])
}
assert(!/47\.971|11\.784/.test(await everywhere()), 'an area gives nobody the spot')
page = await publicFarmPage('hof-gruenwald')
assert.deepEqual([page!.location!.precision, page!.location!.radius > 1000], ['area', true])
assert.equal(where(await locate({ action: 'save', precision: 'exact' })), `${PAGE}&ok=location_saved#map`, 'the spot stays and is shown now')
assert(/47\.97123/.test(await everywhere()))
assert.equal((await read('/api/farm-map/tiles.json')).status, 200)
const tile = await read('/api/farm-map/tiles/10/545/355')
assert.deepEqual([tile.status, tile.headers.get('content-encoding')], [200, 'gzip'])
for (const missing of ['/api/farm-map/tiles/10/1/1', '/api/farm-map/tiles/99/1/1', '/api/farm-map/tiles/a/b/c', '/api/farm-map/overview.svg?q=nothinglikeit'])
  assert.equal((await read(missing)).status, 404, missing)
assert.equal(where(await locate({ action: 'remove' })), `${PAGE}&ok=location_removed#map`)
assert.equal((await publicFarmPage('hof-gruenwald'))!.location, null)
await locate({ action: 'save', latitude: '47.97123', longitude: '11.78456', precision: 'area' })

// The directory narrows by all of this.
const searched = async (query: string) => (await searchFarms(readFarmSearch(key => new URLSearchParams(query).get(key)))).farms.map(item => item.slug)
await edit('', { section: 'offer', practice_organic: 1, offer_farm_shop: 1, offer_box: 1, amenity_parking: 1, products: 'Eggs, Apples' })
for (const query of ['category=honey', 'amenity=parking', 'q=honey', 'rating=2', 'sort=rated'])
  assert.deepEqual(await searched(query), ['hof-gruenwald'], query)
for (const query of ['category=wool', 'amenity=dogs', 'rating=3'])
  assert.deepEqual(await searched(query), [], query)

// --- Reports, also without an account. ---
resetRateLimiters()
assert.equal(where(await submit('/api/farm-profiles/hof-gruenwald/report', { subject: 'review', subject_id: Number(review!.id), reason: 'offensive', details: 'too short' })), `${FARM}?e=report_invalid#report`)
assert.equal(where(await submit('/api/farm-profiles/hof-gruenwald/report', { subject: 'review', subject_id: 9999, reason: 'offensive', details: 'This one does not exist.' })), `${FARM}?e=report_invalid#report`)
assert.equal(where(await submit('/api/farm-profiles/hof-gruenwald/report', { subject: 'review', subject_id: Number(review!.id), reason: 'offensive', details: 'This is not fair to them.', email: 'reader@example.test' })), `${FARM}?ok=reported#report`)
await act('/report', { subject: 'review', subject_id: Number(review!.id), reason: 'spam', details: 'Looks like spam to me.' }, stranger)
await act('/report', { subject: 'review', subject_id: Number(review!.id), reason: 'spam', details: 'Looks like spam to me.' }, stranger)
assert.equal((await rows('farm_reports')).length, 2, 'the same report by the same person is kept once')
assert.equal((await inbox(staff.id, 'farm.staff')).length, 2)
assert.equal(await moderationCount(), 2)

// A reported product goes from the page with its reviews, and comes back with them.
await act('/report', { subject: 'product', subject_id: HONEY, reason: 'wrong', details: 'This is not honey at all.' }, stranger)
const aboutHoney = (await rows('farm_reports', 'subject = \'product\''))[0]!
assert((await moderationQueue()).reports.some(item => item.excerpt.startsWith('Honey')))
await submit(`/api/dashboard/community/reports/${Number(aboutHoney.id)}`, { decision: 'hide' }, { token: staff.token })
assert.deepEqual((await publicFarmPage('hof-gruenwald'))!.catalog, [])
sold = (await rows('farm_products', `id = ${HONEY}`)) as typeof sold
assert(sold[0]!.hidden_at)
await db.deleteFrom('farm_reports').where('id', '=', Number(aboutHoney.id)).execute()

// So does an answered question; one that waits is nobody's to report.
const reportQuestion = (id: number) => act('/report', { subject: 'question', subject_id: id, reason: 'privacy', details: 'My address is in there.' }, stranger)
assert.equal(where(await reportQuestion(asked[1]!)), `${FARM}?e=report_invalid#report`)
assert.equal(where(await reportQuestion(asked[0]!)), `${FARM}?ok=reported#report`)
const aboutQuestion = (await moderationQueue()).reports.find(item => item.excerpt.includes('Munich'))!
await submit(`/api/dashboard/community/reports/${aboutQuestion.id}`, { decision: 'hide' }, { token: staff.token })
assert(!(await publicJson()).includes('Munich'))
await db.updateTable('farm_questions').set({ hidden_at: null }).where('id', '=', asked[0]!).execute()
await db.deleteFrom('farm_reports').where('id', '=', Number(aboutQuestion.id)).execute()

const [report] = await rows('farm_reports')
assert.equal(where(await submit(`/api/dashboard/community/reports/${Number(report!.id)}`, { decision: 'hide' }, { token: owner.token })), '/dashboard', 'only staff decide')
assert.equal((await submit(`/api/dashboard/community/reports/${Number(report!.id)}`, { decision: 'hide' }, { token: owner.token, json: true })).status, 404)
CaptureEmailDriver.clear()
assert.equal(where(await submit(`/api/dashboard/community/reports/${Number(report!.id)}`, { decision: 'hide' }, { token: staff.token })), '/dashboard/community?ok=hidden')
assert.equal(await moderationCount(), 0, 'both reports about the review are settled')
page = await publicFarmPage('hof-gruenwald')
assert.deepEqual([page!.reviewCount, page!.rating, page!.reviews.all], [0, null, 2], 'a hidden review counts for nothing')
assert.equal((await inbox(stranger.id, 'farm.report')).length, 3, 'told about the honey, the question and the review')
assert(CaptureEmailDriver.all().some((mail: any) => JSON.stringify(mail.to ?? mail.message?.to).includes('reader@example.test')), 'who left an address is answered by email')
assert.equal(where(await submit(`/api/dashboard/community/reports/${Number(report!.id)}`, { decision: 'hide' }, { token: staff.token })), '/dashboard/community?e=gone')

// --- Taken down by staff: the farm cannot put it back. ---
const profileId = Number(draft!.id)
assert.equal(where(await submit(`/api/dashboard/community/listings/${profileId}`, { decision: 'hide' }, { token: staff.token })), '/dashboard/community?ok=hidden')
assert.equal((await read('/api/farm-profiles/hof-gruenwald')).status, 404)
const hiddenPicture = `/api/farm-profiles/hof-gruenwald/photos/${Number((await rows('farm_photos', 'kind = \'cover\''))[0]!.id)}`
assert.deepEqual([(await read(hiddenPicture)).status, (await read(hiddenPicture, guest.token)).status, (await read(hiddenPicture, owner.token)).status, (await read(hiddenPicture, staff.token)).status], [404, 404, 200, 200])
assert.equal(where(await edit('/publish', { published: 1 })), `${PAGE}&e=hidden`)
assert.equal(where(await submit(`/api/dashboard/community/listings/${profileId}`, { decision: 'restore' }, { token: staff.token })), '/dashboard/community?ok=restored')

// --- Somebody suggests a farm; staff look at it before anybody sees it. ---
const suggestion = { name: 'Biohof Sommer', region: 'Bayern', town: 'Erding', source_url: 'https://verzeichnis.example/sommer', website: 'https://biohof-sommer.example', email: 'post@biohof-sommer.example', products: 'Milk, Cheese' }
assert.equal(where(await submit('/api/farm-profiles/suggest', suggestion, { token: unverified.token })), '/farms/suggest?e=verify')
assert.equal(where(await submit('/api/farm-profiles/suggest', { ...suggestion, source_url: '' }, { token: guest.token })), '/farms/suggest?e=source')
assert.equal(where(await submit('/api/farm-profiles/suggest', suggestion, { token: guest.token })), '/farms/suggest?ok=suggested')
assert.equal(where(await submit('/api/farm-profiles/suggest', suggestion, { token: stranger.token })), '/farms/suggest?e=known')
assert.equal((await searchFarms({ query: 'sommer' })).total, 0)
const [waiting] = (await moderationQueue()).listings
assert.equal(waiting!.suggestedByEmail, 'guest@example.test')
assert.equal(where(await submit(`/api/dashboard/community/listings/${waiting!.id}`, { decision: 'approve' }, { token: staff.token })), '/dashboard/community?ok=listed')
assert.equal((await inbox(guest.id, 'farm.listing')).length, 1)
assert.equal((await publicFarmPage('biohof-sommer'))!.location?.precision, 'area', 'a listing is put on the map by its town, and never more exactly')
assert.deepEqual((await searchFarms({ query: 'cheese bayern', unclaimed: true })).farms.map(found => found.slug), ['biohof-sommer'])
assert.equal(where(await submit('/api/farm-profiles/suggest', suggestion, { token: stranger.token })), '/farms/suggest?farm=biohof-sommer&e=known')
const listed = (path: string, values: Record<string, string | number>, person = stranger) => submit(`/api/farm-profiles/biohof-sommer${path}`, values, { token: person.token })
assert.equal(where(await listed('/reviews', { rating: 1, body: 'Nobody could answer this one.' })), '/farms/biohof-sommer?e=review_unclaimed#write')
assert.equal(where(await listed('/questions', { body: 'Is anybody there to answer?' })), '/farms/biohof-sommer?e=question_unclaimed#ask')

// --- It is claimed with a code. ---
const CLAIM = '/farms/claim?farm=biohof-sommer'
assert.equal(where(await listed('/claim', { method: 'email' }, unverified)), `${CLAIM}&e=verify`)
assert.equal(where(await listed('/claim', { method: 'email' }, guest)), `${CLAIM}&e=method`, 'who chose the address cannot prove it with that address')
assert.equal(where(await listed('/claim', { method: 'review', message: 'It is mine.' })), `${CLAIM}&e=message`)
assert.equal(where(await listed('/claim', { method: 'email', target_farm_id: farm.id })), `${CLAIM}&e=holding`, 'not with somebody else\'s holding')
CaptureEmailDriver.clear()
assert.equal(where(await listed('/claim', { method: 'email', role: 'owner' })), `${CLAIM}&ok=filed`)
const [sent] = CaptureEmailDriver.all() as any[]
const sentText = JSON.stringify(sent)
assert(sentText.includes('post@biohof-sommer.example') && !sentText.includes('stranger@example.test'), 'the code goes to the farm, not to who asks')
const code = /\b(\d{6})\b/.exec(String(sent.text ?? sent.message?.text))![1]!
const [claim] = await rows('farm_claims')
assert(!JSON.stringify(await rows('farm_claims')).includes(code), 'the code is not stored')
const claimId = Number(claim!.id)
const wrong = code === '000000' ? '000001' : '000000'
assert.equal(where(await submit(`/api/farm-profiles/claims/${claimId}/verify`, { farm: 'biohof-sommer', code }, { token: guest.token })), `${CLAIM}&e=none`, 'the code is no use to anybody else')
assert.equal(where(await submit(`/api/farm-profiles/claims/${claimId}/verify`, { farm: 'biohof-sommer', code: wrong }, { token: stranger.token })), `${CLAIM}&e=code`)
const verified = where(await submit(`/api/farm-profiles/claims/${claimId}/verify`, { farm: 'biohof-sommer', code: `${code.slice(0, 3)} ${code.slice(3)}` }, { token: stranger.token }))
const [newFarm] = await rows('farms', `user_id = ${stranger.id}`)
assert.equal(verified, `/dashboard/profile?farm=${Number(newFarm!.id)}&ok=claimed`)
assert.equal(newFarm!.name, 'Biohof Sommer', 'a holding is made for who had none')
const claimed = (await json(await read('/api/farm-profiles/biohof-sommer'))).farm
assert(claimed.claimed && claimed.verifiedAt)
assert.equal(where(await listed('/claim', { method: 'review', message: 'I would like to have it as well.' }, manager)), `${CLAIM}&e=unclaimable`)
assert.equal((await inbox(stranger.id, 'farm.claim')).length, 1)
assert.equal(where(await submit('/api/dashboard/profile', { farm_id: Number(newFarm!.id), section: 'basics', name: 'Some Other Farm' }, { token: stranger.token })), `/dashboard/profile?farm=${Number(newFarm!.id)}&ok=saved_unverified#basics`, 'verified is said about a name')

// --- Guessing, expiry, and mail to people who did not ask. ---
const listing = async (name: string, values: Record<string, unknown> = {}) => {
  const slug = name.toLowerCase().replaceAll(' ', '-')
  const at = new Date().toISOString()
  await db.insertInto('farm_profiles').values({ uuid: crypto.randomUUID(), slug, name, region: 'Bayern', town: 'Erding', email: `post@${slug}.example`, website: `https://${slug}.example`, status: 'published', source: 'staff', published_at: at, created_at: at, updated_at: at, ...values } as never).execute()
  return slug
}
const guessed = await listing('Hof Guess')
const file = (slug: string, method: string, person = guest, target: number | null = null, now = new Date()) => fileClaim(person.id, target ? [target] : [], { slug, method, role: 'owner', message: 'I have run this farm for twenty years.', phone: '', targetFarmId: target }, now)
const guess = await file(guessed, 'email')
assert(guess.ok)
assert.deepEqual(await verifyClaim(guess.claim.id, guest.id, '123456'), { ok: false, reason: 'expired' }, 'no code was sent yet')
let issued = await issueClaimCode(guess.claim.id)
for (let i = 0; i < 5; i++)
  assert.deepEqual(await verifyClaim(guess.claim.id, guest.id, issued!.code === '111111' ? '222222' : '111111'), { ok: false, reason: 'code' })
assert.deepEqual(await verifyClaim(guess.claim.id, guest.id, issued!.code), { ok: false, reason: 'attempts' }, 'the right code is too late after five wrong ones')
const again = await file(guessed, 'email')
assert(again.ok)
issued = await issueClaimCode(again.claim.id)
assert.deepEqual(await verifyClaim(again.claim.id, guest.id, issued!.code, { now: new Date(Date.now() + 31 * 60_000) }), { ok: false, reason: 'expired' })
assert((await file(guessed, 'email', stranger)).ok)
assert.deepEqual(await file(guessed, 'email', manager), { ok: false, reason: 'too_many' }, 'three codes a day, whoever asks')
assert.equal((await rows('farm_claims', `status = 'pending' AND user_id = ${guest.id}`)).length, 1, 'a new claim replaces the open one')

// --- With a file on the website, connecting a holding that is there; the rival is told. ---
const site = await listing('Hof Website')
const mine = await holding(guest, 'Gretas Hof', [{ name: 'Wiese', hectares: 3 }])
const rival = await file(site, 'review', manager)
const byFile = await file(site, 'website', guest, mine.id)
assert(rival.ok && byFile.ok && byFile.claim.websiteToken.startsWith('openfarm-claim-'))
const serves = (text: string) => async () => new Response(text)
assert.deepEqual(await verifyClaim(byFile.claim.id, guest.id, null, { fetcher: serves('something else') }), { ok: false, reason: 'website' })
assert.deepEqual(await verifyClaim(byFile.claim.id, guest.id, null, { fetcher: serves(byFile.claim.websiteToken) }), { ok: true, farmId: mine.id, slug: site, profileId: Number((await rows('farm_profiles', `slug = '${site}'`))[0]!.id) })
assert.equal((await rows('farm_claims', `id = ${rival.claim.id}`))[0]!.status, 'rejected')
assert.deepEqual(await file(await listing('Hof Second'), 'website', guest, mine.id), { ok: false, reason: 'holding' }, 'a holding has one page')

// --- A page on a shared site proves nothing. ---
const social = await listing('Hof Social', { website: 'https://www.facebook.com/hofsocial', email: null })
assert.deepEqual(await file(social, 'website'), { ok: false, reason: 'method' })

// --- An ownerless holding: staff only, and its records come with it. ---
const at = new Date().toISOString()
const [ownerless] = await db.unsafe<Record<string, unknown>>('INSERT INTO farms (uuid, name, slug, region, segment, hectares, created_at, updated_at) VALUES (?, \'Hof Verlassen\', \'hof-verlassen\', \'Bayern\', \'arable\', 40, ?, ?) RETURNING id', [crypto.randomUUID(), at, at])
assert.deepEqual(await listOwnerlessHoldings({ dryRun: true }), ['Hof Verlassen'])
assert.deepEqual(await listOwnerlessHoldings(), ['Hof Verlassen'])
assert.deepEqual(await listOwnerlessHoldings(), [], 'listed once')
const [left] = (await moderationQueue()).listings
await submit(`/api/dashboard/community/listings/${left!.id}`, { decision: 'approve' }, { token: staff.token })
await db.updateTable('farm_profiles').set({ email: 'post@verlassen.example' }).where('id', '=', left!.id).execute()
assert.deepEqual(await file('hof-verlassen', 'email', stranger), { ok: false, reason: 'method' })
assert.equal(where(await submit('/api/farm-profiles/hof-verlassen/claim', { method: 'review', role: 'family', message: 'My parents ran it until last year.' }, { token: stranger.token })), '/farms/claim?farm=hof-verlassen&ok=filed')
const open = (await moderationQueue()).claims.find(item => item.slug === 'hof-verlassen')!
assert(open.handsOverHolding && !open.contested)
assert.equal(where(await submit(`/api/dashboard/community/claims/${open.id}`, { decision: 'approve' }, { token: stranger.token })), '/dashboard', 'nobody approves their own')
assert.equal(where(await submit(`/api/dashboard/community/claims/${open.id}`, { decision: 'approve' }, { token: staff.token })), '/dashboard/community?ok=approved')
assert.equal(Number((await rows('farms', `id = ${Number(ownerless!.id)}`))[0]!.user_id), stranger.id)

// --- A claim that turns out to be false is taken back. ---
await submit(`/api/farm-profiles/${site}/report`, { reason: 'impersonation', details: 'This is my farm, not theirs.' }, { token: stranger.token })
const siteId = Number((await rows('farm_profiles', `slug = '${site}'`))[0]!.id)
assert.equal(where(await submit(`/api/farm-profiles/${site}/questions`, { body: 'Is this really your farm?' }, { token: stranger.token })), `/farms/${site}?ok=asked#questions`)
await submit(`/api/farm-profiles/${site}/visits`, { what: 'view' })
assert.equal((await rows('farm_page_days', `farm_profile_id = ${siteId}`)).length, 1)
await db.updateTable('farm_profiles').set({ instagram: 'https://www.instagram.com/not-the-farm' }).where('slug', '=', site).execute()
const [falseClaim] = (await moderationQueue()).reports
assert(falseClaim!.canRelease)
assert.equal(where(await submit(`/api/dashboard/community/reports/${falseClaim!.id}`, { decision: 'release' }, { token: staff.token })), '/dashboard/community?ok=released')
const [released] = await rows('farm_profiles', `slug = '${site}'`)
assert.deepEqual([released!.farm_id, released!.claimed_at, released!.status, released!.email, released!.instagram], [null, null, 'pending', null, null], 'no contact of theirs stays')
for (const table of ['farm_questions', 'farm_page_days'])
  assert.equal((await rows(table, `farm_profile_id = ${siteId}`)).length, 0, `${table}: what people told or did there was not for the farm`)
assert.equal((await inbox(guest.id, 'farm.removed')).length, 1)

// --- The account's own copy, and what goes with the account. ---
const copy = JSON.stringify(await collectAccountExport({ id: owner.id, name: 'Olga Owner', email: owner.email, emailVerified: true }))
assert(copy.includes('Eggs & apples') && copy.includes('/api/farm-profiles/hof-gruenwald/photos/') && !copy.includes('guest@example.test'), 'the farm\'s page is in its owner\'s copy, its followers are not')
const guestCopy = await collectAccountExport({ id: guest.id, name: 'Greta Guest', email: guest.email, emailVerified: true }) as Record<string, any[]>
assert.deepEqual([guestCopy.farmsFollowed!.length, guestCopy.farmReviews!.length, guestCopy.farmsSuggested!.length, guestCopy.farmQuestions!.length], [1, 2, 1, 2])
assert(!JSON.stringify(guestCopy.farmClaims).includes('openfarm-claim-'))

await eraseAccount({ id: guest.id, email: guest.email, emailVerified: true } as Parameters<typeof eraseAccount>[0])
for (const table of ['farm_follows', 'farm_reviews', 'farm_review_votes', 'farm_claims', 'farm_questions'])
  assert.equal((await rows(table, `user_id = ${guest.id}`)).length, 0, `${table}: nothing of the guest is left`)
assert.equal((await rows('farm_photos', 'kind = \'review\'')).length, 0, 'nor their pictures')
assert.equal((await rows('farm_profiles', `suggested_by = ${guest.id}`)).length, 0)
assert((await publicFarmPage('biohof-sommer')) !== null, 'the farm they suggested stays')
await eraseAccount({ id: owner.id, email: owner.email, emailVerified: true } as Parameters<typeof eraseAccount>[0])
assert.equal(await publicFarmPage('hof-gruenwald'), null)
for (const table of ['farm_photos', 'farm_posts', 'farm_products', 'farm_reviews', 'farm_reports', 'farm_questions', 'farm_page_days'])
  assert.equal((await rows(table, `farm_profile_id = ${profileId}`)).length, 0, `${table}: the page is gone with its farm`)
assert.equal((await db.unsafe('PRAGMA foreign_key_check')).length, 0)

// --- Every email, in every language, with nothing left to fill in. ---
const [any] = await rows('farm_profiles', 'status = \'published\' AND claimed_at IS NULL')
const claimant = await visitor('claimant@example.test', { name: 'Carla Claimant' })
await db.updateTable('farm_profiles').set({ email: 'post@brief.example', name: 'Hof <Brief>' }).where('id', '=', any!.id as number).execute()
const written = new Date().toISOString()
const claimIn = async (status: string) => {
  await db.deleteFrom('farm_claims').where('user_id', '=', claimant.id).execute()
  return Number((await db.insertInto('farm_claims').values({ uuid: crypto.randomUUID(), farm_profile_id: Number(any!.id), user_id: claimant.id, method: 'email', status, target_farm_id: status === 'approved' ? Number(ownerless!.id) : null, created_at: written } as never).returning(['id']).executeTakeFirstOrThrow()).id)
}
const theirs = await holding(claimant, 'Hof Brief', [])
const run = async (farmId: number | null) => await db.updateTable('farm_profiles').set({ farm_id: farmId }).where('id', '=', any!.id as number).execute()
const subjects = new Set<string>()
for (const locale of ['en', 'de', 'nl'] as const) {
  await saveAccountPreferences(claimant.id, { locale })
  const [reported] = await db.unsafe<{ id: number }>('INSERT INTO farm_reports (uuid, farm_profile_id, subject, reason, status, reporter_email, created_at) VALUES (?, ?, \'profile\', \'closed\', ?, \'reporter@example.test\', ?) RETURNING id', [crypto.randomUUID(), Number(any!.id), locale === 'en' ? 'upheld' : 'dismissed', written])
  const emails = [
    async () => ({ kind: 'claim_code' as const, claimId: await claimIn('pending'), locale }),
    async () => ({ kind: 'claim_decided' as const, claimId: await claimIn('approved') }),
    async () => ({ kind: 'claim_decided' as const, claimId: await claimIn('rejected') }),
    async () => ({ kind: 'report_decided' as const, reportId: Number(reported!.id), locale }),
    async () => {
      await run(theirs.id)
      const [question] = await db.unsafe<{ id: number }>('INSERT INTO farm_questions (uuid, farm_profile_id, user_id, body, created_at) VALUES (?, ?, ?, \'Is <b>this</b> open?\', ?) RETURNING id', [crypto.randomUUID(), Number(any!.id), stranger.id, written])
      return { kind: 'question' as const, questionId: Number(question!.id), userId: claimant.id }
    },
  ]
  for (const email of emails) {
    CaptureEmailDriver.clear()
    const wanted = await email()
    await deliverFarmEmail(wanted)
    const [message] = CaptureEmailDriver.all() as any[]
    const { subject, html, text } = message.message ?? message
    assert(subject.includes('Hof <Brief>'), `${locale} ${wanted.kind}: the subject names the farm`)
    assert(html.includes('Hof &lt;Brief&gt;') && !html.includes('<Brief>'), `${locale} ${wanted.kind}: a name is text`)
    assert(!/\{\w+\}|\{\{|undefined|\{t:/.test(`${subject}${html}${text}`), `${locale} ${wanted.kind}: nothing is left to fill in`)
    assert(html.includes(`lang="${locale}"`))
    assert(!html.includes('#3b82f6') && (!html.includes('class="mail-button"') || html.includes('background-color:#a84011')), `${locale} ${wanted.kind}: in our color`)
    if (wanted.kind === 'question') {
      assert(html.includes('Is &lt;b&gt;this&lt;/b&gt; open?'), 'what somebody wrote is text')
      await run(null)
    }
    if (locale !== 'en' && (wanted.kind === 'claim_decided' || wanted.kind === 'question'))
      assert(html.includes(`/${locale}/`), `${locale}: the button leads to the page in that language`)
    subjects.add(subject)
  }
}
assert(subjects.size >= 12, 'each language has its own words')

// --- Farms brought in from a file wait for staff like any other. ---
const list = join(process.env.TMPDIR ?? '/tmp', `farms-${crypto.randomUUID()}.json`)
await Bun.write(list, JSON.stringify([
  { name: 'Obsthof Linde', region: 'Hessen', town: 'Usingen', source_url: 'https://list.example/linde', products: 'Apples, Pears' },
  { name: 'Obsthof Linde', region: 'Hessen', town: 'Usingen', source_url: 'https://list.example/linde' },
  { name: 'No place', source_url: 'https://list.example/none' },
]))
const command = async (...options: string[]) => {
  const run = Bun.spawn(['bun', 'buddy', 'farms:directory', ...options], { env: process.env, stdout: 'pipe', stderr: 'pipe' })
  const output = await new Response(run.stdout).text() + await new Response(run.stderr).text()
  return { code: await run.exited, output }
}
try {
  const listed = async () => (await rows('farm_profiles', 'name = \'Obsthof Linde\'')).map(row => [row.status, row.source, row.products, row.farm_id])
  assert.equal((await command('--import', list, '--dry-run')).code, 0)
  assert.deepEqual(await listed(), [], 'a dry run changes nothing')
  const imported = await command('--import', list)
  assert.equal(imported.code, 0, imported.output)
  assert.match(imported.output, /1 of 3 farm/)
  assert.deepEqual(await listed(), [['pending', 'staff', 'Apples, Pears', null]])
  assert.notEqual((await command()).code, 0, 'it says what it needs')
}
finally {
  await Bun.file(list).delete()
}

console.log(JSON.stringify({ oracle: 'farm-pages' }))
