import type { Stripe } from '@stacksjs/payments'
import { randomUUID } from 'node:crypto'
import { db } from '@stacksjs/database'
import { log } from '@stacksjs/logging'
import {
  checkoutOutcome,
  describeStripeAvailability,
  isStripeConfigured,
  manageCheckout,
  manageSubscription,
  Payment,
  stacksIdempotencyKey,
  stripeAvailability,
  subscriptionGrantsAccess,
  subscriptionPeriod,
  syncStripeSubscription,
} from '@stacksjs/payments'
import TreeAdoption from '../../Models/TreeAdoption'
import { normalizedAppUrl } from '../formResponse'
import { ensureInitialShipmentsForAdoption } from './catalog'
import type { TreeAdoptionProfileInput } from './catalog'

export interface TreeBillingStatus {
  mode: 'stripe' | 'local'
  stripeConfigured: boolean
  issue: string | null
}

/**
 * Reports whether live/test Stripe billing is active through `@stacksjs/payments`
 * or whether subscriptions are recorded directly in Stacks' local `subscriptions`
 * and `payment_transactions` ledger.
 */
export function treeBillingStatus(): TreeBillingStatus {
  const availability = stripeAvailability()
  const configured = isStripeConfigured() && availability.key && availability.sdk
  return {
    mode: configured ? 'stripe' : 'local',
    stripeConfigured: configured,
    issue: configured ? null : describeStripeAvailability(availability),
  }
}

/** Format minor-unit amounts using `@stacksjs/payments`'s currency-aware formatter. */
export function formatTreeAmount(amountCents: number, currency = 'eur'): string {
  try {
    return Payment.formatAmount(amountCents, currency)
  }
  catch {
    const code = currency.toUpperCase()
    return `${code} ${(amountCents / 100).toFixed(2)}`
  }
}

function addBillingPeriod(start: Date, interval: 'year' | 'month'): Date {
  const next = new Date(start.getTime())
  if (interval === 'month')
    next.setUTCMonth(next.getUTCMonth() + 1)
  else
    next.setUTCFullYear(next.getUTCFullYear() + 1)
  return next
}

async function optionalTableExists(table: 'payment_products' | 'payment_transactions'): Promise<boolean> {
  try {
    const row = await db
      .selectFrom('sqlite_master' as any)
      .select(['name'] as any)
      .where('type' as any, '=', 'table')
      .where('name' as any, '=', table)
      .executeTakeFirst()
    return Boolean(row)
  }
  catch {
    return false
  }
}

async function trySyncLocalPaymentProduct(offering: Record<string, unknown>, key: string, paymentProductId: number | null, providerProductId: string | null): Promise<number | null> {
  if (!await optionalTableExists('payment_products'))
    return null
  try {
    const existingProduct = paymentProductId
      ? await db.selectFrom('payment_products').select(['id']).where('id', '=', paymentProductId).executeTakeFirst()
      : await db.selectFrom('payment_products').select(['id']).where('key', '=', key).executeTakeFirst()

    if (existingProduct) {
      const id = Number(existingProduct.id)
      await db
        .updateTable('payment_products')
        .set({
          name: String(offering.name),
          description: String(offering.box_contents ?? ''),
          unit_price: Number(offering.annual_price_cents),
          status: String(offering.status ?? 'active'),
          ...(providerProductId ? { provider_id: providerProductId } : {}),
        })
        .where('id', '=', id)
        .execute()
      return id
    }

    const inserted = await db
      .insertInto('payment_products')
      .values({
        name: String(offering.name),
        description: String(offering.box_contents ?? ''),
        key,
        unit_price: Number(offering.annual_price_cents),
        status: String(offering.status ?? 'active'),
        provider_id: providerProductId,
      })
      .returning('id')
      .executeTakeFirst()
    return inserted ? Number(inserted.id) : null
  }
  catch (err) {
    if (/no such table|does not exist/i.test(err instanceof Error ? err.message : String(err)))
      return null
    throw err
  }
}

async function tryRecordPaymentTransaction(values: {
  name: string
  description: string
  amount: number
  type: string
  provider_id: string
  user_id: number
}): Promise<void> {
  if (!await optionalTableExists('payment_transactions'))
    return
  try {
    const existing = await db
      .selectFrom('payment_transactions')
      .select(['id'])
      .where('provider_id', '=', values.provider_id)
      .executeTakeFirst()
    if (!existing)
      await db.insertInto('payment_transactions').values(values).execute()
  }
  catch (err) {
    if (!/no such table|does not exist/i.test(err instanceof Error ? err.message : String(err)))
      throw err
  }
}

/**
 * Keeps a Stacks `payment_products` row in sync with a `TreeOffering` (when the
 * commerce bundle's table is migrated) and, when Stripe is configured,
 * provisions a real Stripe Product + recurring Price via `Payment.createProduct`.
 */
export async function syncOfferingPaymentProduct(offeringId: number): Promise<{
  paymentProductId: number | null
  providerProductId: string | null
  providerPriceId: string | null
}> {
  const offering = await db
    .selectFrom('tree_offerings')
    .selectAll()
    .where('id', '=', offeringId)
    .executeTakeFirst() as Record<string, unknown> | undefined
  if (!offering)
    return { paymentProductId: null, providerProductId: null, providerPriceId: null }

  const key = `tree:${String(offering.slug)}`
  let paymentProductId = offering.payment_product_id != null ? Number(offering.payment_product_id) : null
  let providerProductId = offering.provider_product_id ? String(offering.provider_product_id) : null
  let providerPriceId = offering.provider_price_id ? String(offering.provider_price_id) : null

  paymentProductId = await trySyncLocalPaymentProduct(offering, key, paymentProductId, providerProductId)

  if (treeBillingStatus().stripeConfigured && (!providerProductId || !providerPriceId)) {
    try {
      const interval = offering.billing_interval === 'month' ? 'month' : 'year'
      const created = await Payment.createProduct(String(offering.name), Number(offering.annual_price_cents), {
        currency: String(offering.currency ?? 'eur'),
        interval,
        description: String(offering.box_contents ?? ''),
        metadata: {
          farm_id: String(offering.farm_id),
          tree_offering_id: String(offering.id),
          species: String(offering.species ?? ''),
          slug: String(offering.slug ?? ''),
        },
      })
      providerProductId = created.product.id
      providerPriceId = created.price.id
      if (paymentProductId)
        await trySyncLocalPaymentProduct(offering, key, paymentProductId, providerProductId)
    }
    catch (err) {
      log.warn(`[trees/billing] Stripe product sync skipped for offering ${offeringId}: ${err instanceof Error ? err.message : String(err)}`)
    }
  }

  await db
    .updateTable('tree_offerings')
    .set({
      payment_product_id: paymentProductId,
      provider_product_id: providerProductId,
      provider_price_id: providerPriceId,
      updated_at: new Date().toISOString(),
    })
    .where('id', '=', offeringId)
    .execute()

  return { paymentProductId, providerProductId, providerPriceId }
}

export type StartAdoptionOutcome =
  | { ok: true, mode: 'stripe', adoptionId: number, checkoutUrl: string, sessionId: string }
  | { ok: true, mode: 'local', adoptionId: number, subscriptionId: number, shipmentsScheduled: number }
  | { ok: false, code: 'not_found' | 'sold_out' | 'already_adopted' | 'checkout_failed', message: string }

/**
 * Starts a recurring tree-adoption subscription for `user`.
 *
 * Uses `@stacksjs/payments` Stripe Checkout (`mode: 'subscription'`) whenever
 * Stripe is configured, and falls back transparently to Stacks' local
 * `subscriptions` + `payment_transactions` tables in local/dev environments.
 */
export async function startTreeAdoptionSubscription(params: {
  slug: string
  user: { id: number, name: string, email: string }
  profile: TreeAdoptionProfileInput
  quantity?: number
  origin?: string
  localePrefix?: string
}): Promise<StartAdoptionOutcome> {
  const cleanSlug = params.slug.trim().toLowerCase()
  const offering = await db
    .selectFrom('tree_offerings')
    .selectAll()
    .where('slug', '=', cleanSlug)
    .where('deleted_at', 'is', null)
    .where('status', '=', 'active')
    .executeTakeFirst() as Record<string, unknown> | undefined

  if (!offering)
    return { ok: false, code: 'not_found', message: 'Tree offering not found or not currently open for adoption.' }

  const offeringId = Number(offering.id)
  const farmId = Number(offering.farm_id)
  const capacity = Math.max(1, Number(offering.capacity ?? 1))
  const quantity = Math.max(1, Math.min(capacity, Math.trunc(params.quantity ?? 1)))

  const existingAdoptions = await db
    .selectFrom('tree_adoptions')
    .select(['id', 'user_id', 'quantity', 'status'])
    .where('tree_offering_id', '=', offeringId)
    .where('status', 'in', ['active', 'canceling', 'past_due', 'pending'])
    .execute()

  const reserved = existingAdoptions.reduce((sum, row) => sum + Number(row.quantity ?? 1), 0)
  if (reserved + quantity > capacity)
    return { ok: false, code: 'sold_out', message: 'All adoption spots for this tree are currently taken.' }

  if (existingAdoptions.some(row => Number(row.user_id) === params.user.id && row.status !== 'pending'))
    return { ok: false, code: 'already_adopted', message: 'You already have an active adoption for this tree.' }

  const currency = (['eur', 'usd', 'gbp'].includes(String(offering.currency)) ? String(offering.currency) : 'eur') as 'eur' | 'usd' | 'gbp'
  const interval = offering.billing_interval === 'month' ? 'month' : 'year'
  const unitPriceCents = Number(offering.annual_price_cents)
  const shipmentsPerYear = Number(offering.shipments_per_year ?? 2)

  const billing = treeBillingStatus()
  const createdAdoption = await TreeAdoption.create({
    tree_offering_id: offeringId,
    farm_id: farmId,
    user_id: params.user.id,
    billing_mode: billing.mode,
    status: 'pending',
    tree_nickname: params.profile.tree_nickname || null,
    dedication: params.profile.dedication || null,
    quantity,
    unit_price_cents: unitPriceCents,
    currency,
    billing_interval: interval,
    shipments_per_year: shipmentsPerYear,
    shipping_name: params.profile.shipping_name || params.user.name || null,
    shipping_address: params.profile.shipping_address || null,
    cancel_at_period_end: false,
  })
  const adoptionId = Number(createdAdoption.id)

  if (billing.stripeConfigured) {
    const productInfo = await syncOfferingPaymentProduct(offeringId)
    if (productInfo.providerPriceId) {
      const origin = normalizedAppUrl(params.origin || process.env.APP_URL)
      const prefix = params.localePrefix || ''
      const successUrl = `${origin}${prefix}/trees/${cleanSlug}?ok=adopted&session_id={CHECKOUT_SESSION_ID}`
      const cancelUrl = `${origin}${prefix}/trees/${cleanSlug}?e=checkout_canceled`

      const userRow = await db.selectFrom('users').selectAll().where('id', '=', params.user.id).executeTakeFirst() as Record<string, unknown> | undefined
      const userPayer = {
        id: params.user.id,
        name: params.user.name,
        email: params.user.email,
        stripe_id: userRow?.stripe_id ? String(userRow.stripe_id) : undefined,
        async update(values: Record<string, unknown>) {
          if (typeof values.stripe_id === 'string') {
            await db.updateTable('users').set({ stripe_id: values.stripe_id } as any).where('id', '=', params.user.id).execute()
          }
        },
      }

      try {
        const metadata = {
          tree_adoption_id: String(adoptionId),
          tree_offering_id: String(offeringId),
          farm_id: String(farmId),
          user_id: String(params.user.id),
          owner_type: 'tree_adoption',
          owner_id: String(adoptionId),
        }
        const session = await manageCheckout.create(
          userPayer as any,
          {
            mode: 'subscription',
            line_items: [{ price: productInfo.providerPriceId, quantity }],
            shipping_address_collection: {
              allowed_countries: ['DE', 'NL', 'AT', 'BE', 'FR', 'ES', 'IT', 'PT', 'CH', 'GB', 'US'],
            },
            client_reference_id: `tree_adoption:${adoptionId}`,
            metadata,
            subscription_data: { metadata },
            success_url: successUrl,
            cancel_url: cancelUrl,
          },
          { idempotencyKey: stacksIdempotencyKey('tree-adoption.checkout', adoptionId) },
        )

        if (!session.url)
          throw new Error('Stripe returned a checkout session without a redirect URL.')

        await db
          .updateTable('tree_adoptions')
          .set({
            provider_checkout_session_id: session.id,
            updated_at: new Date().toISOString(),
          })
          .where('id', '=', adoptionId)
          .execute()

        return {
          ok: true,
          mode: 'stripe',
          adoptionId,
          checkoutUrl: session.url,
          sessionId: session.id,
        }
      }
      catch (err) {
        log.error(`[trees/billing] Stripe Checkout failed for adoption ${adoptionId}: ${err instanceof Error ? err.message : String(err)}`)
        await db.updateTable('tree_adoptions').set({ status: 'canceled', canceled_at: new Date().toISOString() }).where('id', '=', adoptionId).execute()
        return { ok: false, code: 'checkout_failed', message: 'Could not start Stripe checkout session.' }
      }
    }
  }

  // Local Stacks ledger activation (used when Stripe keys are not configured).
  await syncOfferingPaymentProduct(offeringId)
  const now = new Date()
  const nowIso = now.toISOString()
  const periodEndIso = addBillingPeriod(now, interval).toISOString()
  const localSubId = `local_sub_${randomUUID().slice(0, 12)}`
  const localTxId = `local_tx_${randomUUID().slice(0, 12)}`

  const subInserted = await db
    .insertInto('subscriptions')
    .values({
      type: 'tree_adoption',
      plan: `tree:${cleanSlug}`,
      provider_id: localSubId,
      provider_status: 'active',
      unit_price: unitPriceCents,
      provider_type: 'local',
      provider_price_id: `local_price_${offeringId}`,
      quantity,
      ends_at: null,
      last_used_at: nowIso,
      user_id: params.user.id,
    })
    .returning('id')
    .executeTakeFirst()
  const subscriptionId = Number(subInserted?.id ?? 0)

  await tryRecordPaymentTransaction({
    name: String(offering.name),
    description: `Tree adoption subscription (${interval}) - ${String(offering.harvest_months ?? '')}`,
    amount: unitPriceCents * quantity,
    type: 'subscription',
    provider_id: localTxId,
    user_id: params.user.id,
  })

  await db
    .updateTable('tree_adoptions')
    .set({
      billing_mode: 'local',
      status: 'active',
      subscription_id: subscriptionId || null,
      provider_subscription_id: localSubId,
      current_period_end: periodEndIso,
      started_at: nowIso,
      updated_at: nowIso,
    })
    .where('id', '=', adoptionId)
    .execute()

  const shipmentsScheduled = await ensureInitialShipmentsForAdoption(adoptionId, {
    id: offeringId,
    farm_id: farmId,
    shipments_per_year: shipmentsPerYear,
    harvest_months: String(offering.harvest_months ?? ''),
    box_weight_kg: offering.box_weight_kg != null ? Number(offering.box_weight_kg) : null,
  })

  return {
    ok: true,
    mode: 'local',
    adoptionId,
    subscriptionId,
    shipmentsScheduled,
  }
}

export async function cancelTreeAdoptionForUser(userId: number, adoptionId: number): Promise<'canceled' | 'canceling' | 'not_found'> {
  const adoption = await db
    .selectFrom('tree_adoptions')
    .selectAll()
    .where('id', '=', adoptionId)
    .where('user_id', '=', userId)
    .executeTakeFirst() as Record<string, unknown> | undefined
  if (!adoption || adoption.status === 'canceled')
    return 'not_found'

  const now = new Date().toISOString()
  const providerSubId = adoption.provider_subscription_id ? String(adoption.provider_subscription_id) : null
  const isPending = adoption.status === 'pending'

  if (!isPending && adoption.billing_mode === 'stripe' && providerSubId && treeBillingStatus().stripeConfigured) {
    await Payment.cancelSubscription(providerSubId, { atPeriodEnd: true })
  }

  const nextStatus = isPending ? 'canceled' : 'canceling'
  const endsAt = isPending ? now : (String(adoption.current_period_end ?? '') || now)

  await db
    .updateTable('tree_adoptions')
    .set({
      status: nextStatus,
      cancel_at_period_end: true,
      canceled_at: isPending ? now : null,
      updated_at: now,
    })
    .where('id', '=', adoptionId)
    .where('user_id', '=', userId)
    .execute()

  if (adoption.subscription_id) {
    await db
      .updateTable('subscriptions')
      .set({
        provider_status: isPending ? 'canceled' : 'active',
        ends_at: endsAt,
      })
      .where('id', '=', Number(adoption.subscription_id))
      .execute()
  }

  return nextStatus
}

export async function resumeTreeAdoptionForUser(userId: number, adoptionId: number): Promise<boolean> {
  const adoption = await db
    .selectFrom('tree_adoptions')
    .selectAll()
    .where('id', '=', adoptionId)
    .where('user_id', '=', userId)
    .executeTakeFirst() as Record<string, unknown> | undefined
  if (!adoption || adoption.status !== 'canceling')
    return false

  const providerSubId = adoption.provider_subscription_id ? String(adoption.provider_subscription_id) : null
  if (adoption.billing_mode === 'stripe' && providerSubId && treeBillingStatus().stripeConfigured) {
    await manageSubscription.resume(providerSubId)
  }

  const now = new Date().toISOString()
  await db
    .updateTable('tree_adoptions')
    .set({
      status: 'active',
      cancel_at_period_end: false,
      canceled_at: null,
      updated_at: now,
    })
    .where('id', '=', adoptionId)
    .where('user_id', '=', userId)
    .execute()

  if (adoption.subscription_id) {
    await db
      .updateTable('subscriptions')
      .set({
        provider_status: 'active',
        ends_at: null,
      })
      .where('id', '=', Number(adoption.subscription_id))
      .execute()
  }

  return true
}

export async function createBillingPortalForUser(userId: number, returnUrl: string): Promise<{ ok: true, url: string } | { ok: false, message: string }> {
  const status = treeBillingStatus()
  if (!status.stripeConfigured)
    return { ok: false, message: status.issue || 'Stripe billing portal is not configured on this server.' }

  const user = await db.selectFrom('users').select(['id', 'stripe_id']).where('id', '=', userId).executeTakeFirst() as { id: number, stripe_id?: string | null } | undefined
  if (!user?.stripe_id)
    return { ok: false, message: 'No Stripe customer record is linked to this account yet.' }

  const session = await Payment.billingPortal(String(user.stripe_id), { returnUrl })
  return { ok: true, url: session.url }
}

function adoptionIdFromMetadata(metadata?: Record<string, string | undefined> | null, reference?: string | null): number | null {
  const fromMeta = Number(metadata?.tree_adoption_id ?? '')
  if (Number.isSafeInteger(fromMeta) && fromMeta > 0)
    return fromMeta
  if (reference && reference.startsWith('tree_adoption:')) {
    const fromRef = Number(reference.slice('tree_adoption:'.length))
    if (Number.isSafeInteger(fromRef) && fromRef > 0)
      return fromRef
  }
  return null
}

/**
 * Reconciles a verified Stripe webhook event against `tree_adoptions`,
 * Stacks' `subscriptions` table, `payment_transactions`, and `tree_shipments`.
 */
export async function applyTreeStripeEvent(event: Stripe.Event): Promise<{ handled: boolean, adoptionId?: number }> {
  const outcome = checkoutOutcome(event)
  if (outcome) {
    const adoptionId = adoptionIdFromMetadata(outcome.metadata, outcome.reference)
    if (!adoptionId)
      return { handled: false }

    const adoption = await db
      .selectFrom('tree_adoptions')
      .selectAll()
      .where('id', '=', adoptionId)
      .executeTakeFirst() as Record<string, unknown> | undefined
    if (!adoption)
      return { handled: false }

    const now = new Date().toISOString()
    if (outcome.status === 'paid') {
      let localSubId = adoption.subscription_id ? Number(adoption.subscription_id) : null
      if (outcome.subscriptionId) {
        try {
          const synced = await syncStripeSubscription(outcome.subscriptionId)
          if (synced?.id)
            localSubId = synced.id
        }
        catch {
          // When Stripe refetch is unavailable (e.g. unit tests with synthetic events),
          // upsert the local `subscriptions` row directly so entitlement stays accurate.
          const existingSub = await db
            .selectFrom('subscriptions')
            .select(['id'])
            .where('provider_id', '=', outcome.subscriptionId)
            .executeTakeFirst()
          if (existingSub) {
            localSubId = Number(existingSub.id)
          }
          else {
            const ins = await db
              .insertInto('subscriptions')
              .values({
                type: 'tree_adoption',
                plan: `tree_offering:${String(adoption.tree_offering_id)}`,
                provider_id: outcome.subscriptionId,
                provider_status: 'active',
                unit_price: Number(adoption.unit_price_cents ?? 0),
                provider_type: 'stripe',
                quantity: Number(adoption.quantity ?? 1),
                user_id: Number(adoption.user_id),
              })
              .returning('id')
              .executeTakeFirst()
            localSubId = ins ? Number(ins.id) : null
          }
        }
      }

      const offering = await db
        .selectFrom('tree_offerings')
        .select(['id', 'farm_id', 'name', 'shipments_per_year', 'harvest_months', 'box_weight_kg', 'billing_interval'])
        .where('id', '=', Number(adoption.tree_offering_id))
        .executeTakeFirst() as Record<string, unknown> | undefined

      const interval = offering?.billing_interval === 'month' ? 'month' : 'year'
      const periodEndIso = addBillingPeriod(new Date(), interval).toISOString()

      await db
        .updateTable('tree_adoptions')
        .set({
          status: 'active',
          billing_mode: 'stripe',
          subscription_id: localSubId,
          provider_subscription_id: outcome.subscriptionId ?? (adoption.provider_subscription_id ? String(adoption.provider_subscription_id) : null),
          started_at: String(adoption.started_at || now),
          current_period_end: String(adoption.current_period_end || periodEndIso),
          updated_at: now,
        })
        .where('id', '=', adoptionId)
        .execute()

      const txProviderId = outcome.paymentIntentId || outcome.sessionId
      await tryRecordPaymentTransaction({
        name: String(offering?.name ?? `Tree adoption #${adoptionId}`),
        description: 'Stripe tree adoption checkout',
        amount: Number(outcome.amountTotal ?? adoption.unit_price_cents ?? 0),
        type: 'subscription',
        provider_id: txProviderId,
        user_id: Number(adoption.user_id),
      })

      if (offering) {
        await ensureInitialShipmentsForAdoption(adoptionId, {
          id: Number(offering.id),
          farm_id: Number(offering.farm_id),
          shipments_per_year: Number(offering.shipments_per_year ?? 2),
          harvest_months: String(offering.harvest_months ?? ''),
          box_weight_kg: offering.box_weight_kg != null ? Number(offering.box_weight_kg) : null,
        })
      }
      return { handled: true, adoptionId }
    }

    if (outcome.status === 'expired' || outcome.status === 'failed') {
      if (adoption.status === 'pending') {
        await db
          .updateTable('tree_adoptions')
          .set({ status: 'canceled', canceled_at: now, updated_at: now })
          .where('id', '=', adoptionId)
          .execute()
      }
      return { handled: true, adoptionId }
    }
    return { handled: true, adoptionId }
  }

  if (event.type === 'customer.subscription.updated' || event.type === 'customer.subscription.deleted') {
    const sub = event.data.object as Stripe.Subscription
    const adoptionId = adoptionIdFromMetadata(sub.metadata as Record<string, string | undefined>)
    const adoption = adoptionId
      ? await db.selectFrom('tree_adoptions').selectAll().where('id', '=', adoptionId).executeTakeFirst() as Record<string, unknown> | undefined
      : await db.selectFrom('tree_adoptions').selectAll().where('provider_subscription_id', '=', sub.id).executeTakeFirst() as Record<string, unknown> | undefined
    if (!adoption)
      return { handled: false }

    const period = subscriptionPeriod(sub)
    const grantsAccess = subscriptionGrantsAccess(sub.status)
    const cancelAtPeriodEnd = Boolean(sub.cancel_at_period_end)
    let nextStatus: 'active' | 'past_due' | 'canceling' | 'canceled'
    if (event.type === 'customer.subscription.deleted' || sub.status === 'canceled' || sub.status === 'incomplete_expired')
      nextStatus = 'canceled'
    else if (sub.status === 'past_due' || sub.status === 'unpaid')
      nextStatus = 'past_due'
    else if (grantsAccess && cancelAtPeriodEnd)
      nextStatus = 'canceling'
    else
      nextStatus = grantsAccess ? 'active' : 'canceled'

    const now = new Date().toISOString()
    await db
      .updateTable('tree_adoptions')
      .set({
        status: nextStatus,
        provider_subscription_id: sub.id,
        cancel_at_period_end: cancelAtPeriodEnd || nextStatus === 'canceled',
        current_period_end: period.end ?? (adoption.current_period_end ? String(adoption.current_period_end) : null),
        canceled_at: nextStatus === 'canceled' ? now : null,
        updated_at: now,
      })
      .where('id', '=', Number(adoption.id))
      .execute()

    if (adoption.subscription_id) {
      await db
        .updateTable('subscriptions')
        .set({
          provider_status: sub.status,
          ends_at: nextStatus === 'canceled' ? now : (cancelAtPeriodEnd && period.end ? period.end : null),
        })
        .where('id', '=', Number(adoption.subscription_id))
        .execute()
    }
    return { handled: true, adoptionId: Number(adoption.id) }
  }

  return { handled: false }
}

let webhookHandlersRegistered = false

export function registerTreeStripeWebhookHandlers(): void {
  if (webhookHandlersRegistered)
    return
  webhookHandlersRegistered = true
  Payment.onCheckout({
    completed: async (event) => { await applyTreeStripeEvent(event) },
    expired: async (event) => { await applyTreeStripeEvent(event) },
  })
  Payment.onSubscription({
    updated: async (event) => { await applyTreeStripeEvent(event) },
    deleted: async (event) => { await applyTreeStripeEvent(event) },
  })
}

export async function processTreeStripeWebhook(rawPayload: string, signature: string, secret: string) {
  registerTreeStripeWebhookHandlers()
  return Payment.processWebhook(rawPayload, signature, { secret })
}
