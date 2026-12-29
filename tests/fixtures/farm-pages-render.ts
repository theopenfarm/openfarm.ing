import assert from 'node:assert/strict'
import process from 'node:process'
import { assignRole, createRole } from '@stacksjs/auth/rbac'
import { database, email as emailConfig } from '@stacksjs/config'
import { db } from '@stacksjs/database'
import { injectGlobalAutoImports } from '@stacksjs/server'
import { DEMO_FARM_PAGES } from '../../app/Support/content/demo-farm-pages'
import { addDays, farmClock } from '../../app/Support/farms/hours'
import { moderationQueue } from '../../app/Support/farms/moderation'
import { publishSampleFarmPages } from '../../app/Support/farms/samples'
import { holding, read, submit, visitor } from '../support/console-visitor'
import { grantFarmTeamAccess } from '../../app/Support/team/access'
import { fakePlaces, fakeTiles } from '../support/farm-maps'
import { renderPage, visibleText } from '../support/render-page'

/**
 * The farm pages as each kind of visitor gets them: the directory, a farm's
 * page, claiming, following, the farm's own editor and the staff queue. What
 * people typed is shown as text and never as markup, and every outcome a form
 * can have is said in words on the page it leads back to.
 */

const privateDatabase = process.env.DB_DATABASE_PATH
assert(privateDatabase, 'Private database path is required')
assert.equal(database.connections?.sqlite.database, privateDatabase, 'Private database admission')
assert.equal(emailConfig.default, 'capture', 'mail is captured, not sent')
await injectGlobalAutoImports()
fakePlaces()
fakeTiles()

const HOSTILE = '<img src=x onerror=alert(1)> & {{ 7 * 191 }} {t:nav.trees}'
const markup = (html: string) => html.replace(/<script[\s\S]*?<\/script>/g, '')
const main = (html: string) => markup(html).split('<main')[1]!.split('</main>')[0]!
const farmView = async (slug: string, options: Parameters<typeof renderPage>[1] = {}) => main(await renderPage('farms/[slug]', { path: `farms/${slug}`, params: { slug }, ...options }))
const safe = (html: string, where: string) => {
  assert(!/<img src=x/i.test(html), `${where}: typed markup is not markup`)
  assert(!html.includes('1337'), `${where}: a typed expression is not evaluated`)
  assert(!/\{t:nav\.trees\}/.test(html), `${where}: a typed translation key is not one`)
  assert(!/undefined|\[object Object\]|\bNaN\b|@(?:if|else|endif|foreach|include)\b|\{\{/.test(visibleText(html)), `${where}: prints no leftovers: ${/.{40}(?:undefined|\[object Object\]|\bNaN\b|@(?:if|else|endif|foreach|include)\b|\{\{).{40}/s.exec(visibleText(html))?.[0]}`)
}

const owner = await visitor('owner@example.test', { name: 'Olga Owner' })
const guest = await visitor('guest@example.test', { name: `Greta ${HOSTILE}` })
const agronomist = await visitor('agronomist@example.test')
const unverified = await visitor('unverified@example.test', { verified: false })
const staff = await visitor('staff@example.test')
await createRole('admin')
await assignRole({ id: staff.id }, 'admin')
const farm = await holding(owner, 'Hof Eins', [{ name: 'Acker', hectares: 12 }])
const FARM = `farm=${farm.id}`

// Nothing there yet.
const empty = main(await renderPage('farms'))
assert(empty.includes('{t:farms.emptyTitle}'))
safe(empty, 'empty directory')
const start = main(await renderPage('dashboard/profile', { token: owner.token, query: FARM }))
assert(start.includes('action="/api/dashboard/profile/start"') && !start.includes('name="section"'))

// A page filled with the worst anybody can type.
const edit = async (path: string, values: Record<string, string | number>) => {
  const response = await submit(`/api/dashboard/profile${path}`, { farm_id: farm.id, ...values }, { token: owner.token })
  assert(/[?&]ok=/.test(response.headers.get('location') ?? ''), `${path}: ${response.headers.get('location')}`)
}
await edit('/start', {})
await edit('', { section: 'basics', name: `Hof Eins ${HOSTILE}`, tagline: HOSTILE, about: `${HOSTILE}\n\nSecond paragraph`, founded_year: 1893, hectares: '12,5' })
await edit('', { section: 'contact', region: 'Bayern', town: 'Aying', street: `Weg 1 ${HOSTILE}`, postal_code: '85653', phone: '+49 8095 123', email: 'info@hof-eins.example', website: 'https://hof-eins.example/?a="b"' })
await edit('', { section: 'offer', products: `Eggs, ${HOSTILE}`, offer_farm_shop: 1, practice_organic: 1 })
const soon = addDays(farmClock(new Date()).date, 20)
await edit('', { section: 'hours', day_0: '0:00-23:59', hours_note: HOSTILE, special_0_from: soon, special_0_note: HOSTILE })
await edit('/posts', { kind: 'event', title: HOSTILE, body: HOSTILE, happens_on: soon, starts_at: '10:00', ends_at: '16:00' })
await edit('/posts', { kind: 'news', title: `News ${HOSTILE}`, body: HOSTILE })
await edit('/products', { name: `Eggs ${HOSTILE}`, category: 'eggs', price: '2.80', unit: HOSTILE, description: HOSTILE, month_4: 1, month_5: 1 })
await edit('/location', { action: 'save', latitude: '47.97123', longitude: '11.78456', precision: 'area' })

// A draft: the farm sees it as visitors will, nobody else does.
const slug = String((await db.selectFrom('farm_profiles').select(['slug']).where('farm_id', '=', farm.id).executeTakeFirstOrThrow()).slug)
const draft = await farmView(slug, { token: owner.token })
assert(draft.includes('{t:farms.previewNote}') && draft.includes('id="post-'), 'the preview has its posts too')
for (const token of [null, guest.token, agronomist.token])
  assert((await farmView(slug, { token })).includes('{t:farms.notFoundTitle}'))
const editor = main(await renderPage('dashboard/profile', { token: owner.token, query: FARM }))
safe(editor, 'editor')
assert(editor.includes('{t:farmEditor.stateDraft}') && editor.includes('value="12.5"') && editor.includes('name="published" value="1"') && /name="offer_farm_shop" value="1"\s+checked/.test(editor) && editor.includes('/remove"'), 'the form shows what is saved')
await edit('/publish', { published: 1 })

// The emails somebody can get are the ones they can turn off: a co-manager's are the questions, saved as operations.
const [manager, fieldHand] = [await visitor('manager@example.test'), await visitor('field-hand@example.test')]
for (const [person, role] of [[manager, 'co_manager'], [fieldHand, 'agronomist']] as const)
  assert(grantFarmTeamAccess({ farmId: farm.id, email: person.email, displayName: role, role, fieldIds: null, invitedByUserId: owner.id }).ok)
const emailSwitches = async (token: string) => {
  const html = main(await renderPage('dashboard/notifications', { token }))
  const kept = (type: string) => [...html.matchAll(new RegExp(`<input type="${type}" name="pref_(\\w+)_email"`, 'g'))].map(match => match[1])
  return { shown: kept('checkbox'), kept: kept('hidden'), note: /notificationsCenter\.(emailOwner\w+)/.exec(html)?.[1] }
}
assert.deepEqual(await emailSwitches(owner.token), { shown: ['findings', 'security', 'herding', 'weather', 'operations'], kept: [], note: undefined })
assert.deepEqual(await emailSwitches(manager.token), { shown: ['operations'], kept: ['findings', 'security', 'herding', 'weather'], note: 'emailOwnerAndPage' })
assert.deepEqual(await emailSwitches(fieldHand.token), { shown: [], kept: ['findings', 'security', 'herding', 'weather', 'operations'], note: 'emailOwnerOnly' })

const page = await farmView(slug)
safe(page, 'farm page')
for (const part of ['Second paragraph', '85653 Aying', 'href="tel:+498095123"', 'href="mailto:info@hof-eins.example"', '{t:enums.farmOffer.farm_shop}', '{t:enums.farmPractice.organic}', 'openstreetmap.org/search', '1893', '12.5 ha', '{t:farms.catalogTitle}', '€2.80 / ', 'April to May', '{t:farms.availability.available}', '/map.svg?at=', 'farm-map-circle', '{t:farms.mapArea}', '/cover.svg', '{t:farms.reviewSignIn}', 'name="reason"', 'name="email"'])
  assert(page.includes(part), `the farm page has ${part}`)
assert(!page.includes('{t:farms.claimCta}') && !page.includes('{t:farms.editPage}'))
assert(!/href="javascript:/i.test(page))
assert(!/47\.971|11\.784/.test(await renderPage('farms/[slug]', { path: `farms/${slug}`, params: { slug } })) && editor.includes('value="47.97123"'), 'the spot is in the farm\'s editor and nowhere else')
// What is coming has its own place, with its times and a way into the calendar, and is not in the news as well.
const [eventRow, newsRow] = await db.selectFrom('farm_posts').select(['id']).orderBy('id', 'asc').execute() as { id: number }[]
assert.equal(page.split(`id="post-${eventRow!.id}"`).length - 1, 1, 'an event is on the page once')
assert(page.includes(`/api/farm-profiles/${slug}/events.ics?post=${eventRow!.id}`) && page.includes('id="events-title"') && page.includes(`id="post-${newsRow!.id}"`))
assert(page.includes('{t:farms.specialTitle}') && page.includes('href="#hours-title"'), 'the break and whether it is open')
const jumps = [...page.split('aria-label="{t:farms.jumpLabel}"')[1]!.split('</nav>')[0]!.matchAll(/href="#([^"]+)"/g)].map(match => match[1]!)
assert(jumps.length > 3 && jumps.every(id => page.split(`id="${id}"`).length === 2), `every section link leads somewhere: ${jumps}`)
// What it reports about visits: nothing but which kind of link was used.
assert(page.includes(`data-visits="/api/farm-profiles/${slug}/visits"`) && ['directions', 'contact', 'link'].every(kind => page.includes(`data-visit="${kind}"`)))
assert(!draft.includes('data-visits=') && !draft.includes('share.jpg'), 'a draft is not counted')
assert(page.includes('{t:farms.askSignIn}') && !page.includes('/questions"'))
const headers: Record<string, string> = {}
const whole = await renderPage('farms/[slug]', { path: `farms/${slug}`, params: { slug }, onHeader: (name, value) => { headers[name] = value } })
assert.equal(headers['Cache-Control'], 'public, max-age=30, s-maxage=30, stale-while-revalidate=60', 'an edit is seen soon')
const schemas = [...whole.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].flatMap(match => JSON.parse(match[1]!) as { '@type': string, name?: string }[])
assert(schemas.some(node => node['@type'] === 'LocalBusiness' && node.name?.startsWith('Hof Eins')), 'search engines are told about the farm')
assert(whole.includes('type="application/atom+xml"'))
assert((await farmView(slug, { locale: 'de' })).includes('Montag') && (await farmView(slug, { locale: 'nl' })).includes('maandag'), 'days in the page\'s language')

// Who sees which buttons.
const asOwner = await farmView(slug, { token: owner.token })
assert(asOwner.includes('{t:farms.editPage}') && !asOwner.includes('/follow"') && !asOwner.includes('/reviews"'))
const asGuest = await farmView(slug, { token: guest.token })
assert(asGuest.includes('/follow"') && asGuest.includes('/reviews"') && !asGuest.includes('name="email"') && !asGuest.includes('{t:farms.editPage}'))
assert(!(await farmView(slug, { token: unverified.token })).includes('/reviews"'))

// Followed and reviewed.
await submit(`/api/farm-profiles/${slug}/follow`, {}, { token: guest.token })
await submit(`/api/farm-profiles/${slug}/reviews`, { rating: 4, body: `Great place. ${HOSTILE}` }, { token: guest.token })
const reviewed = await farmView(slug, { token: guest.token })
safe(reviewed, 'reviewed page')
assert(reviewed.includes('name="following" value="0"') && reviewed.includes('/reviews/remove"') && reviewed.includes('--score: 80%') && reviewed.includes('Greta'))

// Asked, and answered.
await submit(`/api/farm-profiles/${slug}/questions`, { body: `Do you deliver? ${HOSTILE}` }, { token: guest.token })
const questionId = Number((await db.selectFrom('farm_questions').select(['id']).executeTakeFirstOrThrow()).id)
assert(!(await farmView(slug)).includes('Do you deliver?') && !(await farmView(slug, { token: agronomist.token })).includes('Do you deliver?'), 'a waiting question is not public')
const waitingView = await farmView(slug, { token: guest.token })
safe(waitingView, 'page with an own question')
assert(waitingView.includes('Do you deliver?') && waitingView.includes(`/questions/${questionId}/remove"`) && waitingView.includes(`action="/api/farm-profiles/${slug}/questions"`))
assert(/<details id="ask"[^>]*\sopen/.test(await farmView(slug, { token: guest.token, query: 'e=question_invalid' })), 'a refused question is asked again at once')
const answerable = main(await renderPage('dashboard/profile', { token: owner.token, query: FARM }))
safe(answerable, 'editor with a question')
assert(answerable.includes(`/questions/${questionId}/answer"`) && answerable.includes('href="#questions"') && answerable.includes('name="special_0_from"') && answerable.includes(`value="${soon}"`) && answerable.includes('{t:farmEditor.visitsTitle}'))
await edit(`/questions/${questionId}/answer`, { answer: `Yes, we do. ${HOSTILE}` })
const answered = await farmView(slug)
safe(answered, 'page with an answer')
assert(answered.includes('Do you deliver?') && answered.includes('Yes, we do.') && answered.includes(`?report=question-${questionId}#report`))
assert(!answered.split('id="questions"')[1]!.split('</section>')[0]!.includes('Greta'), 'who asked is not said')
assert((await farmView(slug, { token: guest.token })).includes(`/questions/${questionId}/remove"`), 'an answered question can be taken back as well')
assert((await farmView(slug, { query: `report=question-${questionId}` })).includes('{t:enums.farmReportSubject.question}'))
const reviewId = Number((await db.selectFrom('farm_reviews').select(['id']).executeTakeFirstOrThrow()).id)
// A review of a product: chosen by the address, changed later, voted for by somebody else.
const eggs = Number((await db.selectFrom('farm_products').select(['id']).executeTakeFirstOrThrow()).id)
assert(new RegExp(`<option value="${eggs}"\\s+selected`).test(await farmView(slug, { token: guest.token, query: `about=${eggs}` })), 'the product from the address is chosen')
await submit(`/api/farm-profiles/${slug}/reviews`, { product_id: eggs, rating: 5, body: `Best eggs. ${HOSTILE}` }, { token: guest.token })
const changing = await farmView(slug, { token: guest.token, query: `about=${eggs}` })
safe(changing, 'changing a product review')
assert(/<details id="write"[^>]*\sopen/.test(changing) && changing.includes(`name="product_id" value="${eggs}"`) && changing.includes('{t:farms.yourReviews}') && !changing.includes('/helpful"'))
const reader = await farmView(slug, { token: agronomist.token, query: `product=${eggs}&sort=helpful` })
assert(reader.includes('data-live-search') && reader.includes('data-search-results') && reader.includes('data-search-filters="ratings"'))
assert(reader.includes('/helpful"') && reader.includes('Best eggs') && !reader.includes('Great place') && reader.includes('{t:farms.reviewsAll}'))
assert((await farmView(slug, { query: 'words=nothinglikeit' })).includes('{t:farms.reviewsNoMatch}'))
assert((await renderPage('farms/[slug]', { path: `farms/${slug}`, params: { slug }, query: 'stars=5' })).includes('noindex'), 'a selection of reviews is not a page of its own')
const reporting = await farmView(slug, { query: `report=review-${reviewId}` })
assert(/<details id="report"[^>]*\sopen/.test(reporting) && reporting.includes(`name="subject_id" value="${reviewId}"`) && reporting.includes('{t:enums.farmReportSubject.review}'))
const following = main(await renderPage('following', { token: guest.token }))
safe(following, 'following')
assert(following.includes(`/farms/${slug}`) && following.includes('id="post-'))
assert(main(await renderPage('following', { token: owner.token })).includes('{t:following.empty}'))
assert(!main(await renderPage('following')).includes(slug))
const answering = main(await renderPage('dashboard/profile', { token: owner.token, query: FARM }))
assert(answering.includes(`/reviews/${reviewId}/reply"`))
safe(answering, 'editor with a review')

// The directory and what it can be narrowed to.
const directory = main(await renderPage('farms'))
safe(directory, 'directory')
assert(directory.includes(`href="/farms/${slug}"`) && directory.includes('{t:farms.latestTitle}') && directory.includes('{t:farms.eventsAll}') && directory.includes('{t:farms.recentReviews}') && directory.includes('/api/farm-map/overview.svg?at=') && directory.includes('category=eggs') && !/47\.971|11\.784/.test(directory))
assert(!main(await renderPage('farms', { query: 'offer=stays' })).includes(`href="/farms/${slug}"`))
assert(main(await renderPage('farms', { query: 'q=eggs+aying&offer=farm_shop&practice=organic&region=Bayern&sort=name' })).includes(`href="/farms/${slug}"`))
safe(main(await renderPage('farms', { query: `q=${encodeURIComponent(HOSTILE)}&region=${encodeURIComponent(HOSTILE)}` })), 'a hostile search')
assert((await renderPage('farms', { query: 'q=eggs' })).includes('noindex'), 'a search is not a page to index')

// Suggested, listed, and claimed by somebody: each step of the claim page.
for (const token of [null, unverified.token])
  assert(!main(await renderPage('farms/suggest', { token })).includes('name="source_url"'))
assert(main(await renderPage('farms/suggest', { token: guest.token })).includes('name="source_url"'))
await submit('/api/farm-profiles/suggest', { name: `Hof Zwei ${HOSTILE}`, region: 'Bayern', town: 'Erding', source_url: 'https://list.example/zwei', website: 'https://hof-zwei.example', email: 'post@hof-zwei.example', about: HOSTILE }, { token: guest.token })
const queue = main(await renderPage('dashboard/community', { token: staff.token }))
safe(queue, 'staff queue with a suggestion')
const [suggested] = (await moderationQueue()).listings
assert(queue.includes(`/api/dashboard/community/listings/${suggested!.id}"`))
await submit(`/api/dashboard/community/listings/${suggested!.id}`, { decision: 'approve' }, { token: staff.token })
const two = suggested!.slug
const listed = await farmView(two)
assert(listed.includes(`/farms/claim?farm=${two}`) && listed.includes('{t:farms.reviewsUnclaimed}'))
assert(!listed.includes('post@hof-zwei.example'), 'the address a claim code goes to is not shown')
assert(!JSON.stringify(await (await read(`/api/farm-profiles/${two}`)).json()).includes('post@hof-zwei.example'), 'nor in the API')

const claimView = async (query: string, token: string | null) => main(await renderPage('farms/claim', { token, query }))
assert((await claimView('', owner.token)).includes('{t:farmClaim.notOpen}'))
assert((await claimView('farm=nowhere', null)).includes('{t:farmClaim.notOpen}'))
assert((await claimView(`farm=${two}`, null)).includes(`/login?next=${encodeURIComponent(`/farms/claim?farm=${two}`)}`))
const ways = await claimView(`farm=${two}`, owner.token)
safe(ways, 'claim page')
assert(['email', 'website', 'review'].every(method => ways.includes(`name="method" value="${method}"`)) && ways.includes('p***@hof-zwei.example') && !ways.includes('post@hof-zwei.example'))
assert(!(await claimView(`farm=${two}`, guest.token)).includes('value="email"'), 'who suggested it is checked by staff')
await submit(`/api/farm-profiles/${two}/claim`, { method: 'website' }, { token: owner.token })
const file = await claimView(`farm=${two}`, owner.token)
assert(file.includes('openfarm-claim-') && file.includes('https://hof-zwei.example/.well-known/openfarm-claim.txt') && file.includes('/withdraw"'))
await submit(`/api/farm-profiles/${two}/claim`, { method: 'email' }, { token: owner.token })
assert((await claimView(`farm=${two}`, owner.token)).includes('name="code"'))
await submit(`/api/farm-profiles/${two}/claim`, { method: 'review', role: 'manager', message: `I run this farm. ${HOSTILE}` }, { token: owner.token })
assert((await claimView(`farm=${two}`, owner.token)).includes('{t:farmClaim.reviewBody}'))
await submit(`/api/farm-profiles/${slug}/report`, { subject: 'review', subject_id: reviewId, reason: 'offensive', details: `Not nice. ${HOSTILE}` })
const busy = main(await renderPage('dashboard/community', { token: staff.token }))
safe(busy, 'staff queue')
assert(busy.includes('{t:enums.farmClaimRole.manager}') && busy.includes('{t:enums.farmReportReason.offensive}') && busy.includes('value="reject"'))
const [claim] = (await moderationQueue()).claims
await submit(`/api/dashboard/community/claims/${claim!.id}`, { decision: 'reject', note: 'Please send a photo of the farm sign.' }, { token: staff.token })
assert((await claimView(`farm=${two}`, owner.token)).includes('Please send a photo of the farm sign.'), 'a refusal gives its reason')
assert((await claimView(`farm=${slug}`, owner.token)).includes('{t:farmClaim.verifyTitle}'), 'one\'s own page can be verified')

// The console: only who may.
for (const token of [owner.token, guest.token, null]) {
  const page = await renderPage('dashboard/community', { token })
  assert(!main(page).includes('/api/dashboard/community/') && !page.includes('href="/dashboard/community"'), 'staff only, and nobody else is told of it')
}
assert(markup(await renderPage('dashboard/community', { token: staff.token })).includes('href="/dashboard/community"'))
assert(!main(await renderPage('dashboard/profile', { token: staff.token, query: FARM })).includes('name="section"'), 'staff read a holding and change nothing on it')
assert(!main(await renderPage('dashboard/profile')).includes('name="section"'))

// Every outcome of a form is said on the page it leads back to.
const codes: [page: string, token: string, query: string, ok: string[], e: string[]][] = [
  ['farms/[slug]', guest.token, '', ['followed', 'unfollowed', 'reviewed', 'review_removed', 'reported', 'helpful', 'unhelpful', 'asked', 'question_removed'], ['question_unclaimed', 'question_own', 'question_invalid', 'question_waiting', 'verify', 'unavailable', 'review_unclaimed', 'review_own', 'review_invalid', 'review_photo', 'review_photo_full', 'helpful_own', 'report_invalid']],
  ['farms', guest.token, '', [], ['unavailable']],
  ['following', guest.token, '', ['followed', 'unfollowed'], ['verify']],
  ['farms/suggest', guest.token, '', ['suggested'], ['verify', 'name', 'place', 'source', 'contact', 'known']],
  ['farms/claim', owner.token, `farm=${two}&`, ['filed', 'withdrawn'], ['verify', 'unclaimable', 'method', 'message', 'phone', 'holding', 'too_many', 'none', 'code', 'expired', 'attempts', 'website', 'taken', 'limit']],
  ['dashboard/profile', owner.token, `${FARM}&`, ['started', 'saved', 'saved_unverified', 'published', 'unpublished', 'photo_added', 'photo_saved', 'photo_removed', 'posted', 'post_removed', 'replied', 'claimed', 'product_added', 'product_saved', 'product_removed', 'located', 'located_town', 'location_saved', 'location_removed', 'answered', 'question_dismissed'], ['special', 'answer', 'product_name', 'price', 'products_full', 'position', 'address_missing', 'address_unknown', 'none', 'section', 'name', 'year', 'hectares', 'email', 'phone', 'website', 'social', 'hours', 'incomplete', 'hidden', 'photo', 'gallery_full', 'photo_full', 'post', 'too_many', 'gone', 'verify']],
  ['dashboard/community', staff.token, '', ['approved', 'rejected', 'listed', 'declined', 'hidden', 'restored', 'dismissed', 'released'], ['gone', 'taken', 'limit', 'holding']],
]
// The table above is every code the actions can answer with.
const said = new Set(codes.flatMap(([, , , ok, e]) => [...ok, ...e]))
for (const file of new Bun.Glob('app/Actions/Farms/*.ts').scanSync()) {
  const source = await Bun.file(file).text()
  const answered = [
    ...source.matchAll(/\b(?:ok|e): (?:\w+ \? )?'(\w+)'(?: : '(\w+)')?/g),
    ...source.matchAll(/^ {2}(\w+): \{ status:/gm),
    ...[...source.matchAll(/_ANSWERS = \{([^}]+)\}/g)].flatMap(match => [...match[1]!.matchAll(/'(\w+)'/g)]),
  ].flatMap(match => [match[1], match[2]]).filter(code => code !== undefined)
  assert(answered.length > 0 || /Farm(?:Public|Map)Actions\.ts$/.test(file), `${file}: its codes are found`)
  assert.deepEqual(answered.filter(code => !said.has(code)), [], `${file}: every code is said on a page`)
}
for (const [name, token, query, ok, e] of codes) {
  const options = name === 'farms/[slug]' ? { path: `farms/${slug}`, params: { slug } } : {}
  for (const code of ok)
    assert(/<p role="status" class="[^"]*console-banner-ok">\s*\S/.test(main(await renderPage(name, { ...options, token, query: `${query}ok=${code}` }))), `${name}: ok=${code}`)
  for (const code of e)
    assert(/role="alert" class="[^"]*console-banner-error">\s*\S/.test(main(await renderPage(name, { ...options, token, query: `${query}e=${code}` }))), `${name}: e=${code}`)
}

// The made-up farms say that they are, and offer nothing that needs a real one.
assert.equal(await publishSampleFarmPages(), 0, 'no page without its holding')
for (const { farmSlug } of DEMO_FARM_PAGES)
  await db.insertInto('farms').values({ user_id: staff.id, name: farmSlug, slug: farmSlug, region: 'Bayern', segment: 'arable', hectares: 40 } as never).execute()
assert.equal(await publishSampleFarmPages(), 3)
assert.equal(await publishSampleFarmPages(), 3, 'every deploy writes them again')
assert.equal((await db.selectFrom('farm_profiles').select(['id']).where('source', '=', 'sample').execute()).length, 3)
const [sample] = await db.selectFrom('farm_profiles').select(['slug']).where('source', '=', 'sample').execute() as { slug: string }[]
const example = await farmView(sample!.slug, { token: guest.token })
safe(example, 'example farm')
assert(example.includes('{t:farms.sampleNote}') && !example.includes('/reviews"') && !example.includes('/report"') && !example.includes('{t:farms.claimCta}') && example.includes('<img src="/api/farm-profiles/') && example.includes('id="product-') && !example.includes('#write'))
// Photos are shown in a size that fits, wherever they are, and open whole.
for (const [where, html] of [['farm page', example], ['directory', main(await renderPage('farms'))]] as const) {
  const shown = [...html.matchAll(/<img[^>]*\bsrc="(\/api\/farm-profiles\/[^"]+\/photos\/[^"]+)"[^>]*>/g)]
  assert(shown.length > 0, `${where} has photos`)
  for (const [tag, address] of shown)
    assert(/\?width=\d+$/.test(address!) && /srcset="[^"]+\?width=320 320w, [^"]+ 1280w"\s+sizes="[^"{]+"/.test(tag), `${where}: ${tag}`)
}
assert(/<a href="\/api\/farm-profiles\/[^"?]+\/photos\/\d+"/.test(example), 'a photo opens whole')
assert([...example.matchAll(/<a href="\/api\/farm-profiles\/[^"?]+\/photos\/\d+"[^>]*>/g)].every(([tag]) => / data-photo\b/.test(tag)) && example.includes('data-photo-viewer'), 'and in the viewer')
assert(!example.includes('data-visits=') && !example.includes('/questions"'), 'an example is not counted and cannot be asked')
const orchard = await renderPage('farms/[slug]', { path: 'farms/landgut-weidenhof', params: { slug: 'landgut-weidenhof' } })
assert(/<meta property="og:image" content="https:\/\/openfarm\.ing\/api\/farm-profiles\/landgut-weidenhof\/share\.jpg\?photo=\d+"/.test(orchard) && !orchard.includes('og:image:width'), 'shared with its own picture')
assert.equal((await db.selectFrom('farm_posts').select(['id']).where('kind', '=', 'event').where('title', '=', DEMO_FARM_PAGES[0]!.event!.title).execute()).length, 1, 'its yearly event is there once, however often it is written')
assert(main(orchard).includes('events.ics?post='))
assert(!(await renderPage('farms/[slug]', { path: `farms/${sample!.slug}`, params: { slug: sample!.slug } })).includes('LocalBusiness'), 'search engines are not told it is a business')

console.log(JSON.stringify({ oracle: 'farm-pages-render' }))
