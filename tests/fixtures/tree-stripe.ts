import assert from 'node:assert/strict'
import { db } from '@stacksjs/database'
import { stripe } from '@stacksjs/payments'
import { treeBillingStatus } from '../../app/Support/trees/billing'
import { createTreeOfferingForHolding, readTreeOfferingInput } from '../../app/Support/trees/catalog'
import { holding, submit, visitor } from '../support/console-visitor'

// Keep Stacks' driver, route, customer persistence and checkout validation real.
// Only the SDK's outbound network calls are replaced in this disposable process.
assert.equal(process.env.STRIPE_SECRET_KEY, 'sk_test_tree_fixture')
assert.equal(treeBillingStatus().mode, 'stripe')
const buyer = await visitor('tree@example.test')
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
assert.deepEqual(checkout.line_items, [{ price: 'price_orchard', quantity: 2 }])
assert.equal(checkout.success_url, `http://localhost/de/trees/${tree.slug}?ok=adopted`)
assert.equal(checkout.cancel_url, `http://localhost/de/trees/${tree.slug}?e=checkout_canceled`)
assert.equal((await db.selectFrom('users').select(['stripe_id']).where('id', '=', buyer.id).executeTakeFirst())?.stripe_id, checkout.customer)
assert.equal((await buy(true)).status, 409)
assert.equal((await db.selectFrom('tree_shipments').selectAll().execute()).length, 0)
console.log(JSON.stringify({ oracle: 'tree-stripe' }))
