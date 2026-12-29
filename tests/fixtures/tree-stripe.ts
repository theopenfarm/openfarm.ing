import assert from 'node:assert/strict'
import { db } from '@stacksjs/database'
import { stripe } from '@stacksjs/payments'
import { serverResponse } from '@stacksjs/router'
import { DEMO_ARABLE_TREES } from '../../app/Support/content/demo-arable'
import { treeBillingStatus } from '../../app/Support/trees/billing'
import { createTreeOfferingForHolding, readTreeOfferingInput } from '../../app/Support/trees/catalog'
import { holding, submit, visitor } from '../support/console-visitor'
import { renderPage } from '../support/render-page'

// Keep Stacks' driver, route, customer persistence and checkout validation real.
// Only the SDK's outbound network calls are replaced in this disposable process.
assert.equal(process.env.STRIPE_SECRET_KEY, 'sk_test_tree_fixture')
assert.equal(treeBillingStatus().mode, 'stripe')
const buyer = await visitor('tree@example.test')
for (const demo of DEMO_ARABLE_TREES) {
  const denied = await submit(`/api/trees/${demo.slug}/adopt`, {}, { token: buyer.token, json: true })
  assert.equal(denied.status, 503)
}
const farm = await holding(await visitor('grower@example.test'), 'Orchard', [])
const fields: Record<string, string> = {
  name: 'Boskoop', species: 'apple', annual_price_eur: '49.90', currency: 'eur',
  billing_interval: 'year', shipments_per_year: '2', harvest_months: 'Oct, Nov',
  box_contents: '5 kg apples', capacity: '4', status: 'active',
}
const input = readTreeOfferingInput(key => fields[key])
assert(input)
const tree = await createTreeOfferingForHolding(farm.id, input)
const buy = (json = false) => submit(`/api/trees/${tree.slug}/adopt`, { quantity: 2 }, { token: buyer.token, referer: `/de/trees/${tree.slug}`, json })
let failProduct = true
let price = 3400
let customers = 0
let checkout: Record<string, any> = {}
Object.assign(stripe.products, {
  create: async () => {
    if (failProduct) throw new Error('Simulated catalog failure')
    return { id: 'prod_orchard' }
  },
})
Object.assign(stripe.prices, {
  create: async () => ({ id: 'price_orchard' }),
  retrieve: async () => ({ active: true, unit_amount: price, currency: 'eur', recurring: { interval: 'year', interval_count: 1 } }),
})
Object.assign(stripe.customers, {
  create: async () => ({ id: `cus_tree_${++customers}` }),
  retrieve: async (id: string) => ({ id }),
})
Object.assign(stripe.checkout.sessions, {
  create: async (params: Record<string, any>, options: { idempotencyKey: string }) => {
    assert(options.idempotencyKey)
    checkout = params
    return { id: 'cs_test_orchard', url: 'https://checkout.stripe.com/c/pay/cs_test_orchard' }
  },
})

assert.equal((await buy(true)).status, 502)
failProduct = false
assert.equal((await buy(true)).status, 502)
assert.equal((await db.selectFrom('tree_adoptions').selectAll().where('status', '!=', 'canceled').execute()).length, 0)
assert.equal((await db.selectFrom('subscriptions').selectAll().execute()).length, 0)
price = 4990
const start = await buy()
assert.equal(start.status, 303)
assert.equal(start.headers.get('Location'), 'https://checkout.stripe.com/c/pay/cs_test_orchard')
assert.equal(checkout.customer, 'cus_tree_1')
assert.equal(checkout.locale, 'de')
assert.equal(checkout.mode, 'subscription')
assert.deepEqual(checkout.allowed_payment_method_types, ['card'])
assert.deepEqual(checkout.adaptive_pricing, { enabled: false })
assert.deepEqual(checkout.line_items, [{ price: 'price_orchard', quantity: 2 }])
assert.equal(checkout.success_url, `http://localhost/de/trees/${tree.slug}?ok=adopted`)
assert.equal(checkout.cancel_url, `http://localhost/de/trees/${tree.slug}?e=checkout_canceled`)
assert.equal((await db.selectFrom('users').select(['stripe_id']).where('id', '=', buyer.id).executeTakeFirst())?.stripe_id, checkout.customer)
assert.equal((await buy(true)).status, 409)
assert.equal((await db.selectFrom('tree_shipments').selectAll().execute()).length, 0)

const profile = (query: string) => renderPage('trees/[slug]', {
  locale: 'de', token: buyer.token, path: `trees/${tree.slug}`, params: { slug: tree.slug }, query,
})
const pending = await profile('ok=adopted')
assert(pending.includes('{t:trees.pendingHelp}') && !pending.includes('{t:trees.okAdopted}'))
assert(!pending.includes('data-print-certificate'))
assert((await profile('e=checkout_canceled')).includes('name="continue_id"'))
Object.assign(stripe.checkout.sessions, {
  retrieve: async (id: string) => ({ id, status: 'open', url: 'https://checkout.stripe.com/c/pay/' + id }),
})
const resume = (token: string) => submit(`/api/trees/${tree.slug}/adopt`, { continue_id: checkout.metadata.tree_adoption_id }, { token, json: true })
assert.equal((await resume((await visitor('other@example.test')).token)).status, 404)
assert.equal((await resume(buyer.token)).status, 201)
assert.equal((await db.selectFrom('tree_adoptions').selectAll().where('status', '=', 'pending').execute()).length, 1)

const subscription = {
  id: 'sub_orchard', customer: checkout.customer, status: 'active', metadata: checkout.metadata,
  items: { data: [{ price: { id: 'price_orchard', unit_amount: price }, quantity: 2, current_period_end: Math.trunc(Date.now() / 1000) + 31536000 }] },
}
Object.assign(stripe.subscriptions, { retrieve: async () => subscription })
const session = {
  id: 'cs_test_orchard', object: 'checkout.session', mode: 'subscription', payment_status: 'paid',
  metadata: checkout.metadata, client_reference_id: checkout.client_reference_id, customer: checkout.customer,
  subscription: subscription.id, currency: 'eur', amount_total: 9980,
  collected_information: { shipping_details: { name: 'Pia Apfel', address: { line1: 'Garten 2', city: 'Kiel', country: 'DE' } } },
}
async function deliver(id: string, object: object, type = 'checkout.session.completed', valid = true, expected = 200) {
  const payload = JSON.stringify({ object: 'event', id, type, livemode: false, data: { object } }, null, 2)
  const signature = await stripe.webhooks.generateTestHeaderStringAsync({ payload, secret: 'whsec_tree_fixture' })
  const response = await serverResponse(new Request('http://localhost/api/payments/webhooks/stripe', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Stripe-Signature': signature },
    body: valid ? payload : payload + ' ',
  }))
  assert(response instanceof Response)
  assert.equal(response.status, valid ? expected : 400, await response.clone().text())
  return await response.json() as { duplicate?: boolean }
}
const boxes = () => db.selectFrom('tree_shipments').selectAll().execute()
await deliver('evt_tampered', session, 'checkout.session.completed', false)
await deliver('evt_before_payment', subscription, 'customer.subscription.updated')
await deliver('evt_unpaid', { ...session, payment_status: 'unpaid' })
await deliver('evt_wrong', { ...session, id: 'cs_test_wrong' })
await deliver('evt_wrong_amount', { ...session, amount_total: 1 })
assert.equal((await boxes()).length, 0)
assert.equal((await db.selectFrom('tree_adoptions').selectAll().where('id', '=', Number(checkout.metadata.tree_adoption_id)).executeTakeFirst())?.status, 'pending')
// A failed second box must roll back the first one and leave the event retryable.
await db.unsafe(`CREATE TRIGGER block_second BEFORE INSERT ON tree_shipments
  WHEN (SELECT count(*) FROM tree_shipments) = 1 BEGIN SELECT RAISE(ABORT, 'test failure'); END`)
await deliver('evt_completed', session, 'checkout.session.completed', true, 500)
assert.equal((await boxes()).length, 0)
await db.unsafe('DROP TRIGGER block_second')
await deliver('evt_completed', session)
assert.equal((await deliver('evt_completed', session)).duplicate, true)
assert.equal((await boxes()).length, 2)
const purchase = await db.selectFrom('tree_adoptions').selectAll().where('status', '=', 'active').executeTakeFirstOrThrow()
assert.equal(purchase.shipping_name, 'Pia Apfel')
assert.equal(purchase.provider_subscription_id, subscription.id)
assert.equal((await db.selectFrom('subscriptions').selectAll().where('user_id', '=', buyer.id).executeTakeFirstOrThrow()).type, 'tree_adoption')
assert(await db.selectFrom('payment_webhook_events').select(['id']).where('event_id', '=', 'evt_completed').executeTakeFirst())
const account = await renderPage('my-trees', { locale: 'de', token: buyer.token })
assert(account.includes('Boskoop') && !account.includes('price_orchard') && !account.includes('stripe (active)'))
assert(!account.includes('{t:trees.adoptionStatus.canceled}'))
assert(account.includes('Oktober') && account.includes('/api/trees/billing-portal'))
const openPortal = () => submit('/api/trees/billing-portal', {}, { token: buyer.token, referer: '/de/my-trees' })
Object.assign(stripe.billingPortal.configurations, { list: () => [] })
let portalParams: Record<string, string> = {}
Object.assign(stripe.billingPortal.sessions, {
  create: async (params: Record<string, string>) => {
    portalParams = params
    return { url: 'https://billing.stripe.com/p/session/test_orchard' }
  },
})
assert.equal((await openPortal()).headers.get('Location'), 'https://billing.stripe.com/p/session/test_orchard')
assert.equal(portalParams.customer, checkout.customer)
assert.equal(portalParams.return_url, 'http://localhost/de/my-trees')
Object.assign(stripe.billingPortal.sessions, { create: async () => { throw new Error('Unavailable') } })
assert.equal((await openPortal()).headers.get('Location'), '/de/my-trees?e=portal_unavailable')
const confirmed = await profile('ok=adopted')
assert(confirmed.includes('{t:trees.okAdopted}') && confirmed.includes('data-print-certificate'))

// A second buyer abandons a separate session. Do not free their spot if Stripe cannot expire it.
const other = await visitor('second@example.test')
Object.assign(stripe.checkout.sessions, {
  create: async () => ({ id: 'cs_test_unfinished', url: 'https://checkout.stripe.com/c/pay/cs_test_unfinished' }),
  expire: async () => { throw new Error('Unavailable') },
})
const opened = await submit(`/api/trees/${tree.slug}/adopt`, {}, { token: other.token, json: true })
const openId = (await opened.json() as { adoptionId: number }).adoptionId
const release = () => submit(`/api/trees/adoptions/${openId}/cancel`, {}, { token: other.token, json: true })
assert.equal((await release()).status, 503)
Object.assign(stripe.checkout.sessions, { expire: async () => ({ status: 'expired' }) })
assert.equal((await release()).status, 200)
assert.equal((await db.selectFrom('tree_adoptions').select(['status']).where('id', '=', openId).executeTakeFirst())?.status, 'canceled')
const released = await renderPage('my-trees', { locale: 'de', token: other.token })
assert(released.includes('{t:myTrees.emptyTitle}') && !released.includes('/api/trees/billing-portal'))
process.env.APP_ENV = 'production'
assert.equal(treeBillingStatus().mode, 'unavailable', 'a test key cannot enable live purchases')
console.log(JSON.stringify({ oracle: 'tree-stripe' }))
