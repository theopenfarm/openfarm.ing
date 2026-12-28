import assert from 'node:assert/strict'
import { Buffer } from 'node:buffer'
import { join } from 'node:path'
import process from 'node:process'
import { assignRole, createRole } from '@stacksjs/auth/rbac'
import { database, email as emailConfig } from '@stacksjs/config'
import { db } from '@stacksjs/database'
import { CaptureEmailDriver } from '@stacksjs/email'
import { injectGlobalAutoImports } from '@stacksjs/server'
import { deliverFarmEmail } from '../../app/Mail/FarmEmails'
import { eraseAccount } from '../../app/Support/account-erasure/erase'
import { collectAccountExport } from '../../app/Support/account-export'
import { saveAccountPreferences } from '../../app/Support/account-preferences'
import { fileClaim, issueClaimCode, verifyClaim } from '../../app/Support/farms/claims'
import { listOwnerlessHoldings } from '../../app/Support/farms/community'
import { moderationCount, moderationQueue } from '../../app/Support/farms/moderation'
import { publicFarmPage, searchFarms } from '../../app/Support/farms/profiles'
import { grantFarmTeamAccess } from '../../app/Support/team/access'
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
assert.equal((await read(`/api/farm-profiles/hof-gruenwald/photos/${Number(firstCover!.id)}`)).status, 404)
for (let i = 0; i < 12; i++)
  await edit('/photos', { kind: 'gallery', photo: jpeg(i + 1) })
assert.equal(where(await edit('/photos', { kind: 'gallery', photo: jpeg(99) })), `${PAGE}&e=gallery_full#photos`)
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

const qr = await read('/api/farm-profiles/hof-gruenwald/qr.svg')
const qrText = await qr.text()
assert(qr.headers.get('content-type')?.startsWith('image/svg+xml') && qrText.includes('https://openfarm.ing/farms/hof-gruenwald') && !qrText.includes('Two-factor'))

// --- Reviews. ---
assert.equal(where(await act('/reviews', { rating: 5, body: 'Lovely farm shop and friendly people.' }, unverified)), `${FARM}?e=verify`)
for (const insider of [owner, manager, agronomist])
  assert.equal(where(await act('/reviews', { rating: 5, body: 'The best farm in the world.' }, insider)), `${FARM}?e=review_own#reviews`)
for (const bad of [{ rating: 6, body: 'More than five stars.' }, { rating: 0, body: 'Less than one star.' }, { rating: 4, body: 'Short' }])
  assert.equal(where(await act('/reviews', bad)), `${FARM}?e=review_invalid#reviews`)
assert.equal(where(await act('/reviews', { rating: 4, body: 'Lovely farm shop and friendly people.' })), `${FARM}?ok=reviewed#reviews`)
assert.deepEqual((await inbox(owner.id, 'farm.review')).map(item => item.body), ['Greta G. gave 4 of 5 stars.'])
assert.equal((await inbox(manager.id, 'farm.review')).length, 1)
assert.equal((await inbox(agronomist.id, 'farm.review')).length, 0)
const [review] = await rows('farm_reviews')
assert.equal(where(await edit(`/reviews/${Number(review!.id)}/reply`, { reply: 'Thank you, Greta!' })), `${PAGE}&ok=replied#reviews`)
assert.equal((await inbox(guest.id, 'farm.review_reply')).length, 1)
let page = await publicFarmPage('hof-gruenwald')
assert.deepEqual([page!.rating, page!.reviewCount, page!.reviews[0]!.person, page!.reviews[0]!.reply, page!.reviews[0]!.adopter], [4, 1, 'Greta G.', 'Thank you, Greta!', false])
await act('/reviews', { rating: 2, body: 'The second visit was a disappointment.' })
page = await publicFarmPage('hof-gruenwald')
assert.deepEqual([page!.reviewCount, page!.rating, page!.reviews[0]!.reply], [1, 2, ''], 'one review per person, and no answer to words that are gone')

// --- Reports, also without an account. ---
assert.equal(where(await submit('/api/farm-profiles/hof-gruenwald/report', { subject: 'review', subject_id: Number(review!.id), reason: 'offensive', details: 'too short' })), `${FARM}?e=report_invalid#report`)
assert.equal(where(await submit('/api/farm-profiles/hof-gruenwald/report', { subject: 'review', subject_id: 9999, reason: 'offensive', details: 'This one does not exist.' })), `${FARM}?e=report_invalid#report`)
assert.equal(where(await submit('/api/farm-profiles/hof-gruenwald/report', { subject: 'review', subject_id: Number(review!.id), reason: 'offensive', details: 'This is not fair to them.', email: 'reader@example.test' })), `${FARM}?ok=reported#report`)
await act('/report', { subject: 'review', subject_id: Number(review!.id), reason: 'spam', details: 'Looks like spam to me.' }, stranger)
await act('/report', { subject: 'review', subject_id: Number(review!.id), reason: 'spam', details: 'Looks like spam to me.' }, stranger)
assert.equal((await rows('farm_reports')).length, 2, 'the same report by the same person is kept once')
assert.equal((await inbox(staff.id, 'farm.staff')).length, 2)
assert.equal(await moderationCount(), 2)

const [report] = await rows('farm_reports')
assert.equal(where(await submit(`/api/dashboard/community/reports/${Number(report!.id)}`, { decision: 'hide' }, { token: owner.token })), '/dashboard', 'only staff decide')
assert.equal((await submit(`/api/dashboard/community/reports/${Number(report!.id)}`, { decision: 'hide' }, { token: owner.token, json: true })).status, 404)
CaptureEmailDriver.clear()
assert.equal(where(await submit(`/api/dashboard/community/reports/${Number(report!.id)}`, { decision: 'hide' }, { token: staff.token })), '/dashboard/community?ok=hidden')
assert.equal(await moderationCount(), 0, 'both reports about the review are settled')
page = await publicFarmPage('hof-gruenwald')
assert.deepEqual([page!.reviewCount, page!.rating], [0, null], 'a hidden review counts for nothing')
assert.equal((await inbox(stranger.id, 'farm.report')).length, 1)
assert(CaptureEmailDriver.all().some((mail: any) => JSON.stringify(mail.to ?? mail.message?.to).includes('reader@example.test')), 'who left an address is answered by email')
assert.equal(where(await submit(`/api/dashboard/community/reports/${Number(report!.id)}`, { decision: 'hide' }, { token: staff.token })), '/dashboard/community?e=gone')

// --- Taken down by staff: the farm cannot put it back. ---
const profileId = Number(draft!.id)
assert.equal(where(await submit(`/api/dashboard/community/listings/${profileId}`, { decision: 'hide' }, { token: staff.token })), '/dashboard/community?ok=hidden')
assert.equal((await read('/api/farm-profiles/hof-gruenwald')).status, 404)
const hiddenPicture = `/api/farm-profiles/hof-gruenwald/photos/${Number(cover!.id)}`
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
assert.deepEqual((await searchFarms({ query: 'cheese bayern', unclaimed: true })).farms.map(found => found.slug), ['biohof-sommer'])
assert.equal(where(await submit('/api/farm-profiles/suggest', suggestion, { token: stranger.token })), '/farms/suggest?farm=biohof-sommer&e=known')
const listed = (path: string, values: Record<string, string | number>, person = stranger) => submit(`/api/farm-profiles/biohof-sommer${path}`, values, { token: person.token })
assert.equal(where(await listed('/reviews', { rating: 1, body: 'Nobody could answer this one.' })), '/farms/biohof-sommer?e=review_unclaimed#reviews')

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
await db.updateTable('farm_profiles').set({ instagram: 'https://www.instagram.com/not-the-farm' }).where('slug', '=', site).execute()
const [falseClaim] = (await moderationQueue()).reports
assert(falseClaim!.canRelease)
assert.equal(where(await submit(`/api/dashboard/community/reports/${falseClaim!.id}`, { decision: 'release' }, { token: staff.token })), '/dashboard/community?ok=released')
const [released] = await rows('farm_profiles', `slug = '${site}'`)
assert.deepEqual([released!.farm_id, released!.claimed_at, released!.status, released!.email, released!.instagram], [null, null, 'pending', null, null], 'no contact of theirs stays')
assert.equal((await inbox(guest.id, 'farm.removed')).length, 1)

// --- The account's own copy, and what goes with the account. ---
const copy = JSON.stringify(await collectAccountExport({ id: owner.id, name: 'Olga Owner', email: owner.email, emailVerified: true }))
assert(copy.includes('Eggs & apples') && copy.includes('/api/farm-profiles/hof-gruenwald/photos/') && !copy.includes('guest@example.test'), 'the farm\'s page is in its owner\'s copy, its followers are not')
const guestCopy = await collectAccountExport({ id: guest.id, name: 'Greta Guest', email: guest.email, emailVerified: true }) as Record<string, any[]>
assert.deepEqual([guestCopy.farmsFollowed!.length, guestCopy.farmReviews!.length, guestCopy.farmsSuggested!.length], [1, 1, 1])
assert(!JSON.stringify(guestCopy.farmClaims).includes('openfarm-claim-'))

await eraseAccount({ id: guest.id, email: guest.email, emailVerified: true } as Parameters<typeof eraseAccount>[0])
for (const table of ['farm_follows', 'farm_reviews', 'farm_claims'])
  assert.equal((await rows(table, `user_id = ${guest.id}`)).length, 0, `${table}: nothing of the guest is left`)
assert.equal((await rows('farm_profiles', `suggested_by = ${guest.id}`)).length, 0)
assert((await publicFarmPage('biohof-sommer')) !== null, 'the farm they suggested stays')
await eraseAccount({ id: owner.id, email: owner.email, emailVerified: true } as Parameters<typeof eraseAccount>[0])
assert.equal(await publicFarmPage('hof-gruenwald'), null)
for (const table of ['farm_photos', 'farm_posts', 'farm_reports'])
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
const subjects = new Set<string>()
for (const locale of ['en', 'de', 'nl'] as const) {
  await saveAccountPreferences(claimant.id, { locale })
  const [reported] = await db.unsafe<{ id: number }>('INSERT INTO farm_reports (uuid, farm_profile_id, subject, reason, status, reporter_email, created_at) VALUES (?, ?, \'profile\', \'closed\', ?, \'reporter@example.test\', ?) RETURNING id', [crypto.randomUUID(), Number(any!.id), locale === 'en' ? 'upheld' : 'dismissed', written])
  const emails = [
    async () => ({ kind: 'claim_code' as const, claimId: await claimIn('pending'), locale }),
    async () => ({ kind: 'claim_decided' as const, claimId: await claimIn('approved') }),
    async () => ({ kind: 'claim_decided' as const, claimId: await claimIn('rejected') }),
    async () => ({ kind: 'report_decided' as const, reportId: Number(reported!.id), locale }),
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
    if (locale !== 'en' && wanted.kind === 'claim_decided')
      assert(html.includes(`/${locale}/`), `${locale}: the button leads to the page in that language`)
    subjects.add(subject)
  }
}
assert(subjects.size >= 9, 'each language has its own words')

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
