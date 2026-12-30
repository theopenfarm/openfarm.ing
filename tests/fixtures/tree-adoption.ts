import type { Stripe } from '@stacksjs/payments'
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { Auth, authCookieName } from '@stacksjs/auth'
import { db } from '@stacksjs/database'
import { syncStripeSubscription } from '@stacksjs/payments'
import { renderTemplate } from '@stacksjs/stx/render'
import { StripeWebhookAction } from '../../app/Actions/Payments/StripeWebhookAction'
import { TreeShipmentExportAction } from '../../app/Actions/Trees/TreeManageActions'
import { TreeHarvestCalendarAction, TreeUpdatesAtomAction } from '../../app/Actions/Trees/TreeAdoptionActions'
import { submit } from '../support/console-visitor'
import { treeNotes } from '../../app/Support/trees/notes'
import Farm from '../../app/Models/Farm'
import TreeAdoption from '../../app/Models/TreeAdoption'
import { grantFarmTeamAccess } from '../../app/Support/team/access'
import {
  applyTreeStripeEvent,
  cancelTreeAdoptionForUser,
  reconcileTreeSubscriptions,
  resumeTreeAdoptionForUser,
  startTreeAdoptionSubscription,
  treeBillingStatus,
  syncOfferingPaymentProduct,
} from '../../app/Support/trees/billing'
import {
  buildTreeShipmentsCsv,
  buildTreeUpdatesAtomXml,
  buildUserHarvestCalendarIcs,
  bulkDispatchTreeShipmentsForHolding,
  confirmTreeShipmentDeliveryForUser,
  countActiveAdoptionsForUser,
  createTreeOfferingForHolding,
  createTreeShipmentForHolding,
  createTreeUpdateForHolding,
  getPublicTreeProfile,
  getUserAdoptionForOffering,
  listHoldingAdoptionsAndShipments,
  listHoldingTreeOfferings,
  listPublicTreeOfferings,
  listUserAdoptions,
  listUserTreeTransactions,
  readTreeOfferingInput,
  setTreeOfferingStatusForHolding,
  updateAdoptionProfileForUser,
  updateTreeOfferingForHolding,
  updateTreeShipmentForHolding,
} from '../../app/Support/trees/catalog'

const now = new Date().toISOString()

async function createUser(name: string, email: string): Promise<number> {
  const inserted = await db
    .insertInto('users')
    .values({
      name,
      email,
      password: 'hashed-test-password',
      email_verified_at: now,
      created_at: now,
      updated_at: now,
    } as any)
    .returning('id')
    .executeTakeFirst()
  assert(inserted?.id, `User ${email} created`)
  return Number(inserted.id)
}

const farmerAId = await createUser('Elena Ortega', 'elena@citrus-farm.test')
const farmerBId = await createUser('Lukas Weber', 'lukas@other-farm.test')
const adopterId = await createUser('Mina Lind', 'mina@adopter.test')
const secondAdopterId = await createUser('Jonas Berg', 'jonas@adopter.test')

const farmA = await Farm.create({
  user_id: farmerAId,
  name: 'Finca Sol',
  slug: 'finca-sol',
  region: 'Andalusia, Spain',
  segment: 'permanent',
  hectares: 18,
})
const farmB = await Farm.create({
  user_id: farmerBId,
  name: 'Hof Nord',
  slug: 'hof-nord',
  region: 'Altes Land, Germany',
  segment: 'permanent',
  hectares: 12,
})

// 1. Farmer A publishes an exclusive Valencia Orange Tree and a shared Picual Olive Tree.
const orange = await createTreeOfferingForHolding(Number(farmA.id), {
  name: 'Valencia Orange Tree #14',
  species: 'orange',
  variety: 'Valencia Late',
  tree_code: 'ROW-04-T14',
  region: 'Andalusia, Spain',
  story: 'South-facing slope irrigated with rainwater cisterns.',
  planted_year: 2016,
  latitude: 37.3891,
  longitude: -5.9845,
  annual_price_cents: 8900,
  currency: 'eur',
  billing_interval: 'year',
  shipments_per_year: 2,
  harvest_months: 'Nov, Feb',
  box_weight_kg: 5,
  box_contents: '5 kg tree-ripened Valencia oranges, unwashed',
  capacity: 1,
  field_id: null,
  status: 'active',
})
const syncedProduct = await syncOfferingPaymentProduct(orange.id)
assert(syncedProduct !== null, 'offering product sync completed cleanly')

const olive = await createTreeOfferingForHolding(Number(farmA.id), {
  name: 'Centenary Picual Olive #3',
  species: 'olive',
  variety: 'Picual',
  tree_code: 'OLV-01-T03',
  region: 'Jaen, Spain',
  story: 'Dry-farmed heritage olive tree pressing cold-extracted oil.',
  planted_year: 1948,
  latitude: 37.7796,
  longitude: -3.7849,
  annual_price_cents: 12900,
  currency: 'eur',
  billing_interval: 'year',
  shipments_per_year: 2,
  harvest_months: 'Nov, Apr',
  box_weight_kg: 2.5,
  box_contents: '2.5 L cold-pressed early harvest extra virgin olive oil',
  capacity: 2,
  field_id: null,
  status: 'active',
})
await syncOfferingPaymentProduct(olive.id)

// 2. Multi-tenant holding isolation: Farmer B cannot edit Farmer A's tree or post updates to it.
const foreignUpdate = await updateTreeOfferingForHolding(Number(farmB.id), orange.id, {
  name: 'Hijacked Tree',
  species: 'orange',
  variety: '',
  tree_code: '',
  region: '',
  story: '',
  planted_year: null,
  latitude: null,
  longitude: null,
  annual_price_cents: 1000,
  currency: 'eur',
  billing_interval: 'year',
  shipments_per_year: 1,
  harvest_months: 'Jan',
  box_weight_kg: null,
  box_contents: 'Hijacked box',
  capacity: 1,
  field_id: null,
  status: 'paused',
})
assert.equal(foreignUpdate.updated, false, 'another holding must not modify Farmer A tree offering')

const foreignJournal = await createTreeUpdateForHolding(Number(farmB.id), orange.id, farmerBId, {
  stage: 'blossom',
  title: 'Unauthorized update',
  body: 'Should never be accepted across holdings.',
  canopy_health_pct: 50,
  rainfall_mm: 5,
  recorded_at: '2026-04-02',
})
assert.equal(foreignJournal, null, 'another holding must not post updates to Farmer A tree')

// 3. Farmer A posts a seasonal journal entry and public catalog/profile reflect it.
const updateId = await createTreeUpdateForHolding(Number(farmA.id), orange.id, farmerAId, {
  stage: 'blossom',
  title: 'Spring orange blossom in full scent',
  body: 'Bees are active across row 4 after 18 mm of gentle rain.',
  canopy_health_pct: 94,
  rainfall_mm: 18.5,
  recorded_at: '2026-04-02',
})
assert(updateId && updateId > 0, 'seasonal update created')

const publicList = await listPublicTreeOfferings({ species: 'orange' })
assert.equal(publicList.length, 1)
assert.equal(publicList[0]!.slug, orange.slug)
assert.equal(publicList[0]!.latestUpdate?.stage, 'blossom')

const profile = await getPublicTreeProfile(orange.slug)
assert(profile, 'public tree profile found')
assert.equal(profile.updates.length, 1)
assert.equal(profile.offering.remainingSpots, 1)

// 4. Adopter subscribes to rent the Valencia Orange Tree (local Stacks ledger billing).
const order = {
  slug: orange.slug,
  user: { id: adopterId, name: 'Mina Lind', email: 'mina@adopter.test' },
  profile: {
    tree_nickname: 'Sunny Valencia',
    dedication: 'For Sunday breakfasts',
    shipping_name: 'Mina Lind',
    shipping_address: 'Gartenweg 12, 20095 Hamburg, Germany',
  },
}
const priorEnvironment = process.env.APP_ENV
try {
  process.env.APP_ENV = 'production'
  assert.equal(treeBillingStatus().mode, 'unavailable')
  const blocked = await startTreeAdoptionSubscription(order)
  assert(!blocked.ok && blocked.code === 'billing_unavailable')
  assert.equal((await listUserAdoptions(adopterId)).length, 0)
  assert.equal((await listUserTreeTransactions(adopterId)).length, 0)
  assert.equal((await getPublicTreeProfile(orange.slug))?.offering.remainingSpots, 1)
}
finally {
  if (priorEnvironment === undefined)
    delete process.env.APP_ENV
  else
    process.env.APP_ENV = priorEnvironment
}
const adopted = await startTreeAdoptionSubscription(order)
assert.equal(adopted.ok, true, 'adoption succeeded')
assert.equal(adopted.mode, 'local')
assert.equal(adopted.shipmentsScheduled, 2, '2 annual harvest shipments auto-scheduled')

// Verify native Stacks subscriptions + payment_transactions rows exist.
const subRow = await db.selectFrom('subscriptions').selectAll().where('id', '=', adopted.subscriptionId).executeTakeFirst()
assert(subRow, 'native subscriptions row exists')
assert.equal(subRow.type, 'tree_adoption')
assert.equal(subRow.provider_status, 'active')

const userTxs = await listUserTreeTransactions(adopterId)
assert.equal(userTxs.length, 1)
assert.equal(userTxs[0]!.amount, 8900)

// 5. Capacity enforcement: second adopter is rejected when exclusive tree is full.
const soldOut = await startTreeAdoptionSubscription({
  slug: orange.slug,
  user: { id: secondAdopterId, name: 'Jonas Berg', email: 'jonas@adopter.test' },
  profile: { tree_nickname: '', dedication: '', shipping_name: 'Jonas Berg', shipping_address: '' },
})
assert.equal(soldOut.ok, false)
assert.equal(soldOut.code, 'sold_out')

// 6. Farmer A tracks and ships Box #1; Farmer B cannot touch it.
const holdingAdoptions = await listHoldingAdoptionsAndShipments(Number(farmA.id))
assert.equal(holdingAdoptions.length, 1)
const firstBox = holdingAdoptions[0]!.shipments[0]!
assert.equal(firstBox.status, 'scheduled')

const foreignShipEdit = await updateTreeShipmentForHolding(Number(farmB.id), firstBox.id, {
  status: 'shipped',
  scheduled_for: firstBox.scheduledFor,
  weight_kg: 5.2,
  carrier: 'Intruder',
  tracking_code: 'BAD',
  notes: '',
})
assert.equal(foreignShipEdit.updated, false, 'other holding cannot update shipment')
assert.equal(foreignShipEdit.transitionedToShipped, false)

const shippedOk = await updateTreeShipmentForHolding(Number(farmA.id), firstBox.id, {
  status: 'shipped',
  scheduled_for: firstBox.scheduledFor,
  weight_kg: 5.3,
  carrier: 'DHL GoGreen',
  tracking_code: 'JJD14099887766',
  notes: '13.4 Brix sweetness, picked at dawn',
})
assert.equal(shippedOk.updated, true)
assert.equal(shippedOk.transitionedToShipped, true)

const extraBoxId = await createTreeShipmentForHolding(Number(farmA.id), {
  tree_adoption_id: adopted.adoptionId,
  season_label: 'Bonus Late Harvest Box',
  status: 'scheduled',
  scheduled_for: 'Mar 2027',
  weight_kg: 3,
  carrier: '',
  tracking_code: '',
  notes: '',
})
assert(extraBoxId && extraBoxId > 0)

// 7. Adopter follows tree profile, updates nickname, cancels at period end, and resumes.
const profileSaved = await updateAdoptionProfileForUser(adopterId, adopted.adoptionId, {
  tree_nickname: 'Golden Valencia',
  dedication: 'Family grove',
  shipping_name: 'Mina Lind',
  shipping_address: 'Hafenstrasse 8, 20095 Hamburg, Germany',
})
assert.equal(profileSaved, true)

const wrongUserCancel = await cancelTreeAdoptionForUser(secondAdopterId, adopted.adoptionId)
assert.equal(wrongUserCancel, 'not_found', 'another user cannot cancel adopter subscription')

const canceled = await cancelTreeAdoptionForUser(adopterId, adopted.adoptionId)
assert.equal(canceled, 'canceling')
const resumed = await resumeTreeAdoptionForUser(adopterId, adopted.adoptionId)
assert.equal(resumed, true)

const adopterView = await getUserAdoptionForOffering(adopterId, orange.id)
assert(adopterView)
assert.equal(adopterView.treeNickname, 'Golden Valencia')
assert.equal(adopterView.status, 'active')
assert.equal(adopterView.shipments.length, 3)
assert.equal(adopterView.shipments[0]!.carrier, 'DHL GoGreen')

const myTrees = await listUserAdoptions(adopterId)
assert.equal(myTrees.length, 1)

// 8. Stale pending checkout expiry, Stripe shipping extraction, and invoice renewal webhooks.
const staleTime = new Date(Date.now() - 45 * 60_000).toISOString()
await db
  .insertInto('tree_adoptions')
  .values({
    uuid: 'stale-pending-checkout-test',
    tree_offering_id: olive.id,
    farm_id: Number(farmA.id),
    user_id: farmerBId,
    billing_mode: 'stripe',
    status: 'pending',
    quantity: 2,
    unit_price_cents: 12900,
    currency: 'eur',
    billing_interval: 'year',
    shipments_per_year: 2,
    cancel_at_period_end: 0,
    created_at: staleTime,
    updated_at: staleTime,
  })
  .execute()

// Adopting the olive tree expires the 45-minute-old pending reservation atomically.
const oliveAdoptedAfterExpiry = await startTreeAdoptionSubscription({
  slug: olive.slug,
  user: { id: farmerBId, name: 'Lukas Weber', email: 'lukas@other-farm.test' },
  profile: { tree_nickname: '=SUM(A1)', dedication: '', shipping_name: 'Lukas Weber', shipping_address: 'Musterstr 5, Berlin' },
})
assert.equal(oliveAdoptedAfterExpiry.ok, true, 'stale pending checkout released its spot')

const pendingStripeAdoption = await TreeAdoption.create({
  tree_offering_id: olive.id,
  farm_id: Number(farmA.id),
  user_id: secondAdopterId,
  billing_mode: 'stripe',
  status: 'pending',
  quantity: 1,
  unit_price_cents: 12900,
  currency: 'eur',
  billing_interval: 'year',
  shipments_per_year: 2,
  cancel_at_period_end: false,
})
const stripeAdoptionId = Number(pendingStripeAdoption.id)

await db.updateTable('users').set({ stripe_id: 'cus_test_jonas_1' }).where('id', '=', secondAdopterId).execute()
await db.updateTable('tree_adoptions').set({ provider_checkout_session_id: 'cs_test_tree_1' }).where('id', '=', stripeAdoptionId).execute()
await syncStripeSubscription({
  id: 'sub_test_olive_1', customer: 'cus_test_jonas_1', status: 'active', metadata: { type: 'tree_adoption' },
  items: { data: [{ quantity: 1, price: { id: 'price_olive_1', unit_amount: 12900 } }] },
} as unknown as Stripe.Subscription, { refetch: false })
const checkoutEvent = {
  id: 'evt_test_tree_checkout_1',
  type: 'checkout.session.completed',
  data: {
    object: {
      id: 'cs_test_tree_1',
      mode: 'subscription',
      payment_status: 'paid',
      client_reference_id: `tree_adoption:${stripeAdoptionId}`,
      subscription: 'sub_test_olive_1',
      payment_intent: 'pi_test_olive_1',
      customer: 'cus_test_jonas_1',
      amount_total: 12900,
      currency: 'eur',
      collected_information: {
        shipping_details: {
          name: 'Jonas Berg',
          address: { line1: 'Olivenweg 9', postal_code: '80331', city: 'Munich', country: 'DE' },
        },
      },
      metadata: { tree_adoption_id: String(stripeAdoptionId) },
    },
  },
} as unknown as Stripe.Event

const checkoutApplied = await applyTreeStripeEvent(checkoutEvent)
assert.equal(checkoutApplied.handled, true)
assert.equal(checkoutApplied.adoptionId, stripeAdoptionId)

const stripeAdoptionAfterCheckout = await getUserAdoptionForOffering(secondAdopterId, olive.id)
assert(stripeAdoptionAfterCheckout)
assert.equal(stripeAdoptionAfterCheckout.status, 'active')
assert.equal(stripeAdoptionAfterCheckout.providerSubscriptionId, 'sub_test_olive_1')
assert.equal(stripeAdoptionAfterCheckout.shippingName, 'Jonas Berg')
assert(stripeAdoptionAfterCheckout.shippingAddress.includes('Olivenweg 9'), 'Stripe Checkout shipping address synced')
assert.equal(stripeAdoptionAfterCheckout.shipments.length, 2, 'Stripe webhook auto-scheduled 2 olive harvest boxes')

// Failed invoice moves adoption to past_due; renewal invoice restores active and schedules next year's boxes idempotently.
await applyTreeStripeEvent({
  id: 'evt_test_tree_inv_fail_1',
  type: 'invoice.payment_failed',
  data: { object: { id: 'in_fail_1', subscription: 'sub_test_olive_1' } },
} as unknown as Stripe.Event)
assert.equal((await getUserAdoptionForOffering(secondAdopterId, olive.id))?.status, 'past_due')

const nextYearStartSec = Math.floor(Date.now() / 1000) + 86400 * 365
const renewalInvoiceEvent = {
  id: 'evt_test_tree_inv_paid_2027',
  type: 'invoice.paid',
  data: {
    object: {
      id: 'in_renew_2027',
      subscription: 'sub_test_olive_1',
      billing_reason: 'subscription_cycle',
      amount_paid: 12900,
      period_start: nextYearStartSec,
      lines: { data: [{ period: { end: nextYearStartSec + 86400 * 365 } }] },
    },
  },
} as unknown as Stripe.Event

await applyTreeStripeEvent(renewalInvoiceEvent)
await applyTreeStripeEvent(renewalInvoiceEvent)
const afterRenewal = await getUserAdoptionForOffering(secondAdopterId, olive.id)
assert.equal(afterRenewal?.status, 'active')
assert.equal(afterRenewal?.shipments.length, 4, 'renewal scheduled 2 next-year boxes idempotently without duplicates')

// Formula-safe CSV export and quick status toggle.
const csv = await buildTreeShipmentsCsv(Number(farmA.id), 'open')
assert(csv.includes('DHL GoGreen'), 'CSV includes carrier')
assert(csv.includes('\'=SUM(A1)'), 'CSV neutralizes spreadsheet formula injection')
assert.equal(await setTreeOfferingStatusForHolding(Number(farmB.id), orange.id, 'paused'), false, 'foreign holding cannot pause offering')
assert.equal(await setTreeOfferingStatusForHolding(Number(farmA.id), orange.id, 'paused'), true, 'owner can pause offering')
assert.equal(await setTreeOfferingStatusForHolding(Number(farmA.id), orange.id, 'active'), true, 'owner can reactivate offering')
assert.equal(await countActiveAdoptionsForUser(adopterId), 1)

const cancelPeriodEndEvent = {
  id: 'evt_test_tree_sub_upd_1',
  type: 'customer.subscription.updated',
  data: {
    object: {
      id: 'sub_test_olive_1',
      status: 'active',
      cancel_at_period_end: true,
      metadata: { tree_adoption_id: String(stripeAdoptionId) },
      items: { data: [{ current_period_end: Math.floor(Date.now() / 1000) + 86400 * 180 }] },
    },
  },
} as unknown as Stripe.Event

await applyTreeStripeEvent(cancelPeriodEndEvent)
const cancelingAdoption = await getUserAdoptionForOffering(secondAdopterId, olive.id)
assert.equal(cancelingAdoption?.status, 'canceling')
assert.equal(cancelingAdoption?.cancelAtPeriodEnd, true)

const deletedEvent = {
  id: 'evt_test_tree_sub_del_1',
  type: 'customer.subscription.deleted',
  data: {
    object: {
      id: 'sub_test_olive_1',
      status: 'canceled',
      cancel_at_period_end: true,
      metadata: { tree_adoption_id: String(stripeAdoptionId) },
      items: { data: [] },
    },
  },
} as unknown as Stripe.Event

await applyTreeStripeEvent(deletedEvent)
const afterDelete = await db.selectFrom('tree_adoptions').select(['status']).where('id', '=', stripeAdoptionId).executeTakeFirst()
assert.equal(afterDelete?.status, 'canceled')

// Verify daily reconciliation expires stale pending checkouts and finalizes ended canceling adoptions.
const oldPendingTs = new Date(Date.now() - 45 * 60_000).toISOString()
const pastEndTs = new Date(Date.now() - 3_600_000).toISOString()
const stalePendingInserted = await db
  .insertInto('tree_adoptions')
  .values({
    uuid: 'reconcile-stale-pending-test',
    tree_offering_id: olive.id,
    farm_id: Number(farmA.id),
    user_id: secondAdopterId,
    billing_mode: 'stripe',
    status: 'pending',
    quantity: 1,
    unit_price_cents: 12900,
    currency: 'eur',
    billing_interval: 'year',
    shipments_per_year: 2,
    cancel_at_period_end: 0,
    created_at: oldPendingTs,
    updated_at: oldPendingTs,
  })
  .returning('id')
  .executeTakeFirst()
const endedCancelingInserted = await db
  .insertInto('tree_adoptions')
  .values({
    uuid: 'reconcile-ended-canceling-test',
    tree_offering_id: olive.id,
    farm_id: Number(farmA.id),
    user_id: secondAdopterId,
    billing_mode: 'local',
    status: 'canceling',
    quantity: 1,
    unit_price_cents: 12900,
    currency: 'eur',
    billing_interval: 'year',
    shipments_per_year: 2,
    cancel_at_period_end: 1,
    current_period_end: pastEndTs,
  })
  .returning('id')
  .executeTakeFirst()

const reconciled = await reconcileTreeSubscriptions()
assert.equal(reconciled.expiredPending, 1, 'reconciliation expired 1 stale pending checkout')
assert.equal(reconciled.finalizedCanceling, 1, 'reconciliation finalized 1 ended canceling adoption')
const staleRowAfter = await db.selectFrom('tree_adoptions').select(['status']).where('id', '=', Number(stalePendingInserted?.id)).executeTakeFirst()
const endedRowAfter = await db.selectFrom('tree_adoptions').select(['status']).where('id', '=', Number(endedCancelingInserted?.id)).executeTakeFirst()
assert.equal(staleRowAfter?.status, 'canceled')
assert.equal(endedRowAfter?.status, 'canceled')

// Verify harvest .ics calendar feed (unauthenticated 401 and authenticated RFC 5545 output).
const unauthCalRes = await TreeHarvestCalendarAction.handle({ headers: new Headers() } as unknown as RequestInstance)
assert.equal(unauthCalRes.status, 401, 'harvest calendar requires authentication')
const icsDirect = await buildUserHarvestCalendarIcs(adopterId, 'Mina Lind')
assert(icsDirect.includes('BEGIN:VCALENDAR'), 'harvest calendar starts with VCALENDAR')
assert(icsDirect.includes('BEGIN:VEVENT'), 'harvest calendar includes scheduled harvest box VEVENT')
assert(icsDirect.includes('Golden Valencia'), 'harvest calendar labels event with tree nickname')

// Verify search filtering, Atom 1.0 XML journal feed, bulk shipment dispatch, and adopter delivery confirmation.
const searchHit = await listPublicTreeOfferings({ query: 'Valencia' })
assert.equal(searchHit.length, 1, 'search query finds Valencia offering')
const searchMiss = await listPublicTreeOfferings({ query: 'does-not-exist-xyz' })
assert.equal(searchMiss.length, 0, 'search query returns empty for non-matching term')

const atomXml = await buildTreeUpdatesAtomXml(orange.slug, 'https://openfarm.ing')
assert(atomXml && atomXml.includes('<feed xmlns="http://www.w3.org/2005/Atom">'), 'Atom feed XML built')
assert(atomXml.includes('Spring orange blossom in full scent'), 'Atom feed includes journal update title')
assert(!atomXml.includes('—') && !atomXml.includes('–'), 'Atom feed contains zero em-dashes')

const atomRes = await TreeUpdatesAtomAction.handle({
  getParam: (key: string) => key === 'slug' ? orange.slug : undefined,
  headers: new Headers(),
  url: `https://openfarm.ing/api/trees/${orange.slug}/updates.xml`,
} as unknown as RequestInstance)
assert.equal(atomRes.status, 200)
assert((atomRes.headers.get('content-type') ?? '').includes('application/atom+xml'))

const foreignConfirm = await confirmTreeShipmentDeliveryForUser(secondAdopterId, firstBox.id)
assert.equal(foreignConfirm.confirmed, false, 'other adopter cannot confirm someone else\'s shipment')

const bulkForeign = await bulkDispatchTreeShipmentsForHolding(Number(farmB.id), { targetStatus: 'packed', carrier: 'Bad' })
assert.equal(bulkForeign.updatedIds.length, 0, 'other holding cannot bulk dispatch farmA shipments')

const bulkPacked = await bulkDispatchTreeShipmentsForHolding(Number(farmA.id), {
  targetStatus: 'packed',
  offeringId: orange.id,
  carrier: 'DHL GoGreen',
  notes: 'Packed fresh in Valencia',
})
assert.equal(bulkPacked.updatedIds.length, 1, 'only the next box is packed, not the ones planned for later')
assert.equal(bulkPacked.shippedIds.length, 0, 'packing does not emit shipped IDs')
const packedAgain = await bulkDispatchTreeShipmentsForHolding(Number(farmA.id), { targetStatus: 'packed', offeringId: orange.id })
assert.deepEqual(packedAgain.updatedIds, [], 'packing twice does not reach for the box after the next one')
const bulkAdoption = (await listHoldingAdoptionsAndShipments(Number(farmA.id))).find(item => item.shipments.some(box => bulkPacked.updatedIds.includes(box.id)))!
await db.updateTable('tree_adoptions').set({ status: 'canceled' }).where('id', '=', bulkAdoption.id).execute()
const afterCancel = await bulkDispatchTreeShipmentsForHolding(Number(farmA.id), { targetStatus: 'shipped', offeringId: bulkAdoption.treeOfferingId })
assert.deepEqual(afterCancel.updatedIds, [], 'a cancelled adoption is sent no box')
await db.updateTable('tree_adoptions').set({ status: bulkAdoption.status }).where('id', '=', bulkAdoption.id).execute()

// Editing a tree keeps its position unless the request names one, and the page's own form names it.
const offeringInput = readTreeOfferingInput(key => ({
  name: 'Valencia Orange Tree #14',
  species: 'orange',
  annual_price_eur: '89.00',
  shipments_per_year: '2',
  harvest_months: 'Nov, Feb',
  box_contents: '5 kg tree-ripened Valencia oranges',
  capacity: '1',
} as Record<string, string>)[key])!
await db.updateTable('tree_offerings').set({ latitude: 37.3891, longitude: -5.9845 }).where('id', '=', orange.id).execute()
await updateTreeOfferingForHolding(Number(farmA.id), orange.id, offeringInput, { keepPosition: true })
const placed = (await listHoldingTreeOfferings(Number(farmA.id))).find(tree => tree.id === orange.id)
assert.deepEqual([placed?.latitude, placed?.longitude], [37.3891, -5.9845], 'an edit without a position keeps the tree where it stands')

// Verify StripeWebhookAction rejects missing config / missing signature.
const prevSecret = process.env.STRIPE_WEBHOOK_SECRET
try {
  delete process.env.STRIPE_WEBHOOK_SECRET
  const missingSecretRes = await StripeWebhookAction.handle({ headers: new Headers() } as unknown as RequestInstance)
  assert.equal(missingSecretRes.status, 503)

  process.env.STRIPE_WEBHOOK_SECRET = 'whsec_test_secret'
  const missingSigRes = await StripeWebhookAction.handle({ headers: new Headers() } as unknown as RequestInstance)
  assert.equal(missingSigRes.status, 400)
}
finally {
  if (prevSecret === undefined)
    delete process.env.STRIPE_WEBHOOK_SECRET
  else
    process.env.STRIPE_WEBHOOK_SECRET = prevSecret
}

// 9. Signed-in top navigation renders workspace links and omits Pricing & marketing mega-menus.
const issued = await Auth.createToken({ id: farmerAId, name: 'Elena Ortega', email: 'elena@citrus-farm.test' } as any, 'tree-nav-test')
const token = typeof issued === 'string' ? issued : String((issued as { plainTextToken?: string, token?: string }).plainTextToken ?? (issued as { token?: string }).token ?? '')
assert(token.length > 0, 'session token issued for nav test')

const stxOptions = {
  partialsDir: resolve('resources/partials'),
  layoutsDir: resolve('resources/views/layouts'),
}
const ctx = globalThis as { requestContext?: unknown }
const prevCtx = ctx.requestContext
try {
  // Signed-in render
  ctx.requestContext = {
    url: () => 'https://openfarm.ing/dashboard/trees',
    cookie: (name: string) => name === authCookieName() ? token : null,
  }
  const signedInHtml = await renderTemplate(resolve('resources/views/dashboard/trees.stx'), {
    context: {},
    options: stxOptions,
    processClientScripts: false,
    templateOnly: true,
  })
  assert(signedInHtml.includes('data-signed-in="true"'), 'signed-in header carries data-signed-in')
  assert(signedInHtml.includes('data-workspace-role="farmer"'), 'farmer with holding gets farmer workspace nav')
  assert(signedInHtml.includes('href="/dashboard/trees'), 'the menu leads to the trees of a farm that has some')
  assert(!signedInHtml.includes('href="/my-trees"'), 'a farmer who adopted no tree is not offered a page of adopted trees')
  assert(signedInHtml.includes('action="/api/auth/sign-out"'), 'signed-in top nav includes Sign out')
  assert(!signedInHtml.includes('href="/pricing"'), 'signed-in top nav omits Pricing')
  assert(!signedInHtml.includes('class="mega mega-features"'), 'signed-in top nav omits marketing mega-menus')
  assert(signedInHtml.includes('Valencia Orange Tree #14'), 'farmer console renders holding tree offering')
  assert(signedInHtml.includes('/api/dashboard/trees/shipments/export'), 'farmer console links to CSV shipping manifest')
  assert(signedInHtml.includes('/api/dashboard/trees/shipments/bulk'), 'farmer console renders bulk dispatch form')
  assert(signedInHtml.includes('name="latitude" value="37.3891"'), 'the edit form carries the tree\'s position')
  assert(signedInHtml.includes('mina@adopter.test'), 'the farmer sees who adopted')

  // Somebody who may only look at the fields sees neither the adopters nor their addresses.
  const scoutId = await createUser('Tom Scout', 'scout@agronomy.test')
  assert(grantFarmTeamAccess({ farmId: Number(farmA.id), email: 'scout@agronomy.test', displayName: 'Tom Scout', role: 'agronomist', invitedByUserId: farmerAId }).ok)
  const scoutIssued = await Auth.createToken({ id: scoutId, name: 'Tom Scout', email: 'scout@agronomy.test' } as any, 'tree-scout-test')
  const scoutToken = typeof scoutIssued === 'string' ? scoutIssued : String((scoutIssued as { plainTextToken?: string, token?: string }).plainTextToken ?? (scoutIssued as { token?: string }).token ?? '')
  const asScout = (path: string, body: Record<string, unknown> = {}) => ({
    method: 'GET',
    url: `https://openfarm.ing${path}`,
    headers: new Headers({ authorization: `Bearer ${scoutToken}`, accept: 'application/json' }),
    get: (key: string) => body[key],
  }) as unknown as RequestInstance
  ctx.requestContext = {
    url: () => `https://openfarm.ing/dashboard/trees?farm=${farmA.id}`,
    cookie: (name: string) => name === authCookieName() ? scoutToken : null,
  }
  const scoutHtml = await renderTemplate(resolve('resources/views/dashboard/trees.stx'), { context: {}, options: stxOptions, processClientScripts: false, templateOnly: true })
  assert(scoutHtml.includes('Valencia Orange Tree #14'), 'an agronomist sees the trees')
  assert(!scoutHtml.includes('mina@adopter.test') && !scoutHtml.includes('/shipments/export'), 'but no adopter and no address list')
  const refusedCsv = await TreeShipmentExportAction.handle(asScout('/api/dashboard/trees/shipments/export', { farm: farmA.id }))
  assert.equal(refusedCsv.status, 403, 'the shipping manifest is not theirs to download')
  assert(!signedInHtml.includes('—') && !signedInHtml.includes('–'), 'zero em-dashes in rendered console')

  // Public directory /trees renders search form
  ctx.requestContext = {
    url: () => 'https://openfarm.ing/trees?q=Valencia',
    cookie: () => null,
  }
  const directoryHtml = await renderTemplate(resolve('resources/views/trees.stx'), {
    context: {},
    options: stxOptions,
    processClientScripts: false,
    templateOnly: true,
  })
  assert(directoryHtml.includes('name="q"'), 'directory renders search input')
  assert(directoryHtml.includes('Valencia Orange Tree #14'), 'directory search returns matching tree')
  assert(!directoryHtml.includes('—') && !directoryHtml.includes('–'), 'zero em-dashes in directory')

  // Adopter (no holding) tree profile render
  const adopterIssued = await Auth.createToken({ id: adopterId, name: 'Mina Lind', email: 'mina@adopter.test' } as any, 'adopter-view-test')
  const adopterToken = typeof adopterIssued === 'string' ? adopterIssued : String((adopterIssued as { plainTextToken?: string, token?: string }).plainTextToken ?? (adopterIssued as { token?: string }).token ?? '')
  const thread = `/api/trees/${orange.slug}/notes`
  const note = { body: 'Pick up after Friday', visibility: 'private', user_id: farmerAId }
  const comment = { body: 'Beautiful blossom this spring!', visibility: 'public' }
  const member = { token: adopterToken, json: true }
  assert.equal((await submit(thread, note, { json: true })).status, 401)
  assert.equal((await submit(thread, { ...comment, body: '<a href="https://spam.example">spam</a>' }, member)).status, 422)
  assert.equal((await submit(thread, { ...note, visibility: 'everyone' }, member)).status, 422)
  assert.equal((await submit(thread, { ...comment, body: '<b>buy</b>' }, member)).status, 422)
  assert.equal((await submit(thread, { ...note, body: note.body + ' {t:nav.trees}' }, member)).status, 201)
  assert.equal((await submit(thread, comment, member)).status, 201)
  const mine = await treeNotes(orange.id, adopterId)
  assert.equal(mine.length, 2)
  const privateEntry = mine.find(row => row.personal)!
  assert(privateEntry.own)
  assert.equal(privateEntry.body, 'Pick up after Friday { t:nav.trees}')
  for (const viewer of [null, farmerAId, secondAdopterId])
    assert.deepEqual((await treeNotes(orange.id, viewer)).map(row => row.body), [comment.body])
  const remove = { operation: 'delete', entry_id: privateEntry.id }
  assert.equal((await submit(thread, remove, { token, json: true })).status, 404)
  ctx.requestContext = {
    url: () => `https://openfarm.ing/trees/${orange.slug}`,
    cookie: (name: string) => name === authCookieName() ? adopterToken : null,
  }
  const profileHtml = await renderTemplate(resolve('resources/views/trees/[slug].stx'), {
    context: { params: { slug: orange.slug } },
    options: stxOptions,
    processClientScripts: false,
    templateOnly: true,
  })
  assert(directoryHtml.includes('/images/trees/orange.webp'))
  assert(profileHtml.includes('/images/trees/orange.webp'))
  assert(profileHtml.includes(comment.body) && profileHtml.includes(note.body))
  assert.equal((await submit(thread, remove, member)).status, 200)
  assert.equal((await treeNotes(orange.id, adopterId)).length, 1)
  assert(profileHtml.includes('Golden Valencia'), 'tree profile shows adopter custom nickname')
  assert(profileHtml.includes('DHL GoGreen'), 'tree profile shows shipment carrier')
  assert(profileHtml.includes('Spring orange blossom in full scent'), 'tree profile shows orchard journal entry')
  assert(profileHtml.includes('<svg viewBox="0 0 640 210"'), 'tree profile renders canopy health and rainfall SVG chart')
  assert(profileHtml.includes('tree-certificate'), 'tree profile renders printable adoption certificate')
  assert(profileHtml.includes(`/api/trees/${orange.slug}/updates.xml`), 'tree profile links to Atom journal feed')
  assert(profileHtml.includes('"@type":"Product"'), 'tree profile renders Schema.org Product JSON-LD')
  assert(profileHtml.includes('"@type":"Offer"'), 'tree profile renders Schema.org Offer JSON-LD')
  const profileHeader = profileHtml.slice(0, profileHtml.indexOf('</header>'))
  assert(profileHeader.includes('data-signed-in="true"'), 'signed-in adopter header has workspace nav')
  assert(profileHeader.includes('data-workspace-role="adopter"'), 'adopter without holding gets adopter workspace nav')
  assert(profileHeader.includes('class="nav-badge">1<'), 'adopter top nav shows active adopted tree badge count')
  assert(!profileHeader.includes('href="/pricing"'), 'signed-in adopter does not see Pricing in top nav')
  assert(!profileHeader.includes('href="/dashboard/fields"'), 'adopter without holding does not see empty farm links in top nav')
  assert(!profileHtml.includes('—') && !profileHtml.includes('–'), 'zero em-dashes in tree profile')

  // Adopter /my-trees view exposes harvest calendar .ics download
  ctx.requestContext = {
    url: () => 'https://openfarm.ing/my-trees',
    cookie: (name: string) => name === authCookieName() ? adopterToken : null,
  }
  const myTreesHtml = await renderTemplate(resolve('resources/views/my-trees.stx'), {
    context: {},
    options: stxOptions,
    processClientScripts: false,
    templateOnly: true,
  })
  assert(myTreesHtml.includes('href="/api/trees/calendar.ics"'), 'my-trees renders harvest calendar .ics download link')
  assert(myTreesHtml.includes(`/api/trees/shipments/${firstBox.id}/delivered`), 'my-trees shows confirm delivery button for shipped box')
  assert(!myTreesHtml.includes('—') && !myTreesHtml.includes('–'), 'zero em-dashes in my-trees')

  // Adopter confirms delivery of shipped box
  const confirmOk = await confirmTreeShipmentDeliveryForUser(adopterId, firstBox.id)
  assert.equal(confirmOk.confirmed, true, 'adopter confirms receipt of own shipped box')
  const confirmAgain = await confirmTreeShipmentDeliveryForUser(adopterId, firstBox.id)
  assert.equal(confirmAgain.confirmed, false, 'already delivered box cannot be confirmed twice')

  // Authenticated GET /api/trees/calendar.ics returns valid calendar response
  const authedCalRes = await TreeHarvestCalendarAction.handle({
    headers: new Headers({ cookie: `${authCookieName()}=${adopterToken}` }),
  } as unknown as RequestInstance)
  assert.equal(authedCalRes.status, 200)
  assert((authedCalRes.headers.get('content-type') ?? '').includes('text/calendar'))
  const authedCalBody = await authedCalRes.text()
  assert(authedCalBody.includes('BEGIN:VCALENDAR') && authedCalBody.includes('Golden Valencia'))

  // The start page and the menu beside it lead a farmer to their trees.
  ctx.requestContext = {
    url: () => `https://openfarm.ing/dashboard?farm=${Number(farmA.id)}`,
    cookie: (name: string) => name === authCookieName() ? token : null,
  }
  const dashHtml = await renderTemplate(resolve('resources/views/dashboard.stx'), {
    context: {},
    options: stxOptions,
    processClientScripts: false,
    templateOnly: true,
  })
  assert(dashHtml.includes(`href="/dashboard/trees?farm=${Number(farmA.id)}"`), 'dashboard overview links to holding orchard trees')
  assert(dashHtml.includes(`/dashboard/trees?farm=${Number(farmA.id)}#boxes`), 'the start page says that harvest boxes are waiting')
  assert(!dashHtml.includes('—') && !dashHtml.includes('–'), 'zero em-dashes in dashboard')
}
finally {
  ctx.requestContext = prevCtx
}

console.log(JSON.stringify({ oracle: 'tree-adoption', offerings: 2, adoptions: 2, verified: true }))
