import type { Stripe } from '@stacksjs/payments'
import type { SiteLocale } from '../translations'
import { randomUUID } from 'node:crypto'
import { db, sqliteWriteOptions } from '@stacksjs/database'
import { log } from '@stacksjs/logging'
import {
  checkoutOutcome,
  describeStripeAvailability,
  invoiceOutcome,
  isStripeConfigured,
  manageCheckout,
  manageSubscription,
  Payment,
  reconcileStripeSubscriptions,
  stacksIdempotencyKey,
  stripe,
  stripeAvailability,
  subscriptionGrantsAccess,
  subscriptionPeriod,
} from '@stacksjs/payments'
import { DEMO_ARABLE_TREES } from '../content/demo-arable'
import { normalizedAppUrl } from '../formResponse'
import { publishHoldingEvent } from '../realtime/stream-hub'
import { isProductionEnv } from '../security/key-material'
import { inTransaction } from '../transaction'
import { numberLocale, pageLocale } from '../translations'
import { ensureInitialShipmentsForAdoption, scheduleRenewalShipmentsForAdoption } from './catalog'
import type { TreeAdoptionProfileInput } from './catalog'
import { queueTreeAdoptionActivatedEmails } from './notifications'

/** Pending checkout sessions older than this release their reserved spot. */
export const STALE_PENDING_CHECKOUT_MS = 30 * 60_000

export interface TreeBillingStatus {
  mode: 'stripe' | 'local' | 'unavailable'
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
  const live = /^(?:sk|rk)_live_/.test(process.env.STRIPE_SECRET_KEY?.trim() ?? '')
  const configured = isStripeConfigured() && availability.key && availability.sdk && (!isProductionEnv() || live)
  // Checkout must be able to receive payment confirmation before reserving a tree.
  const unavailable = isProductionEnv() && (!configured || !process.env.STRIPE_WEBHOOK_SECRET?.trim().startsWith('whsec_'))
  return {
    mode: unavailable ? 'unavailable' : configured ? 'stripe' : 'local',
    stripeConfigured: configured,
    issue: !configured ? describeStripeAvailability(availability) ?? 'A live Stripe key is required.' : unavailable ? 'Stripe webhook is not configured.' : null,
  }
}

// Seeded examples have invented harvests. They must never accept real money.
export function demoTree(slug: string): boolean {
  return DEMO_ARABLE_TREES.some(example => example.slug === slug)
}

/** A minor-unit amount as the reader's language writes it: "€89.50", "89,50 €". */
export function formatTreeAmount(amountCents: number, currency = 'eur', locale: SiteLocale = pageLocale()): string {
  try {
    return new Intl.NumberFormat(numberLocale(locale), { style: 'currency', currency: currency.toUpperCase() }).format(amountCents / 100)
  }
  catch {
    const code = currency.toUpperCase()
    return `${code} ${(amountCents / 100).toFixed(2)}`
  }
}

/**
 * Formats annualized recurring revenue grouped strictly per currency so
 * mixed EUR/USD/GBP offerings are never added together into a false sum.
 */
export function formatRevenueByCurrency(
  adoptions: ReadonlyArray<{ status: string, billingInterval: 'year' | 'month', unitPriceCents: number, quantity: number, currency: string }>,
  defaultCurrency = 'eur',
): string {
  const totals = new Map<string, number>()
  for (const item of adoptions) {
    if (item.status !== 'active' && item.status !== 'canceling')
      continue
    const cur = (item.currency || defaultCurrency).toLowerCase()
    const annualized = (item.billingInterval === 'month' ? item.unitPriceCents * 12 : item.unitPriceCents) * Math.max(1, item.quantity)
    totals.set(cur, (totals.get(cur) ?? 0) + annualized)
  }
  if (totals.size === 0)
    return formatTreeAmount(0, defaultCurrency)
  return [...totals.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([cur, cents]) => formatTreeAmount(cents, cur))
    .join(' + ')
}

function safePublishHoldingEvent(farmId: number, event: string, data: Record<string, unknown>): void {
  try {
    publishHoldingEvent(farmId, event, data)
  }
  catch {
    // Live SSE hub is best-effort when operational KV is unavailable in isolated unit tests.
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
export async function syncOfferingPaymentProduct(
  offeringId: number,
  options: { rotatePrice?: boolean } = {},
): Promise<{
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

  if (treeBillingStatus().stripeConfigured && !demoTree(String(offering.slug))) {
    const interval = offering.billing_interval === 'month' ? 'month' : 'year'
    const currency = String(offering.currency ?? 'eur').toLowerCase()
    const amountCents = Number(offering.annual_price_cents)
    try {
      if (!providerProductId || !providerPriceId) {
        const created = await Payment.createProduct(String(offering.name), amountCents, {
          currency,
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
      else if (options.rotatePrice) {
        // Stripe prices are immutable: mint a new recurring price on the existing product
        // so existing subscribers keep their original rate while new adopters get the updated price.
        const rotated = await Payment.price.create({
          product: providerProductId,
          unit_amount: amountCents,
          currency,
          recurring: { interval },
          metadata: {
            farm_id: String(offering.farm_id),
            tree_offering_id: String(offering.id),
            slug: String(offering.slug ?? ''),
          },
        })
        providerPriceId = rotated.id
      }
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
  | { ok: false, code: 'not_found' | 'sold_out' | 'already_adopted' | 'checkout_failed' | 'billing_unavailable', message: string }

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
  continueId?: number
  localePrefix?: string
}): Promise<StartAdoptionOutcome> {
  const cleanSlug = params.slug.trim().toLowerCase()
  const billing = treeBillingStatus()
  const mode = billing.mode
  if (mode === 'unavailable' || (mode === 'stripe' && demoTree(cleanSlug)))
    return { ok: false, code: 'billing_unavailable', message: 'New tree subscriptions are temporarily unavailable.' }

  if (params.continueId) {
    const [pending] = await db.unsafe<{ id: number, provider_checkout_session_id: string }>(`
      SELECT a.id, a.provider_checkout_session_id FROM tree_adoptions a
      JOIN tree_offerings t ON t.id = a.tree_offering_id
      WHERE a.id = ? AND a.user_id = ? AND a.status = 'pending' AND a.billing_mode = 'stripe'
        AND t.slug = ? AND t.deleted_at IS NULL AND t.status = 'active'`, [params.continueId, params.user.id, cleanSlug])
    if (!pending)
      return { ok: false, code: 'not_found', message: 'Checkout not found.' }
    if (pending.provider_checkout_session_id && mode === 'stripe') {
      try {
        const session = await stripe.checkout.sessions.retrieve(String(pending.provider_checkout_session_id))
        if (session.status === 'open' && session.url)
          return { ok: true, mode, adoptionId: Number(pending.id), sessionId: session.id, checkoutUrl: session.url }
      }
      catch {
        log.warn(`[trees/billing] Could not retrieve checkout for adoption ${pending.id}`)
      }
    }
    return { ok: false, code: 'checkout_failed', message: 'This checkout is no longer open.' }
  }

  const nowDate = new Date()
  const nowIso = nowDate.toISOString()
  const staleCutoffIso = new Date(nowDate.getTime() - STALE_PENDING_CHECKOUT_MS).toISOString()

  // Atomically check capacity, release stale pending checkouts, and reserve the spot
  // inside a SQLite immediate write transaction so concurrent buyers cannot oversubscribe.
  const reservation = await inTransaction(async (trx) => {
    const offering = await trx
      .selectFrom('tree_offerings')
      .selectAll()
      .where('slug', '=', cleanSlug)
      .where('deleted_at', 'is', null)
      .where('status', '=', 'active')
      .executeTakeFirst() as Record<string, unknown> | undefined

    if (!offering)
      return { ok: false as const, code: 'not_found' as const, message: 'Tree offering not found or not currently open for adoption.' }

    const offeringId = Number(offering.id)
    const farmId = Number(offering.farm_id)
    const capacity = Math.max(1, Number(offering.capacity ?? 1))
    const quantity = Math.max(1, Math.min(capacity, Math.trunc(params.quantity ?? 1)))

    // Only abandon attempts with no Stripe session. Stripe releases hosted sessions via webhook.
    await trx
      .updateTable('tree_adoptions')
      .set({ status: 'canceled', canceled_at: nowIso, updated_at: nowIso })
      .where('tree_offering_id', '=', offeringId)
      .where('status', '=', 'pending')
      .where('provider_checkout_session_id', 'is', null)
      .where('created_at', '<', staleCutoffIso)
      .execute()

    const existingAdoptions = await trx
      .selectFrom('tree_adoptions')
      .select(['id', 'user_id', 'quantity', 'status'])
      .where('tree_offering_id', '=', offeringId)
      .where('status', 'in', ['active', 'canceling', 'past_due', 'pending'])
      .execute()

    if (existingAdoptions.some(row => Number(row.user_id) === params.user.id))
      return { ok: false as const, code: 'already_adopted' as const, message: 'You already have an active adoption for this tree.' }

    const reserved = existingAdoptions.reduce((sum, row) => sum + Number(row.quantity ?? 1), 0)
    if (reserved + quantity > capacity)
      return { ok: false as const, code: 'sold_out' as const, message: 'All adoption spots for this tree are currently taken.' }

    const currency = (['eur', 'usd', 'gbp'].includes(String(offering.currency)) ? String(offering.currency) : 'eur') as 'eur' | 'usd' | 'gbp'
    const interval: 'year' | 'month' = offering.billing_interval === 'month' ? 'month' : 'year'
    const unitPriceCents = Number(offering.annual_price_cents)
    const shipmentsPerYear = Number(offering.shipments_per_year ?? 2)

    const uuid = randomUUID()
    const inserted = await trx
      .insertInto('tree_adoptions')
      .values({
        uuid,
        tree_offering_id: offeringId,
        farm_id: farmId,
        user_id: params.user.id,
        billing_mode: mode,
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
        cancel_at_period_end: 0,
        created_at: nowIso,
        updated_at: nowIso,
      })
      .returning('id')
      .executeTakeFirstOrThrow()

    return {
      ok: true as const,
      adoptionId: Number(inserted.id),
      uuid,
      offering,
      offeringId,
      farmId,
      quantity,
      currency,
      interval,
      unitPriceCents,
      shipmentsPerYear,
    }
  }, sqliteWriteOptions())

  if (!reservation.ok)
    return reservation

  const { adoptionId, offering, offeringId, farmId, quantity, interval, unitPriceCents, shipmentsPerYear } = reservation

  if (mode === 'stripe') {
    try {
      const productInfo = await syncOfferingPaymentProduct(offeringId)
      if (!productInfo.providerPriceId)
        throw new Error('No recurring Stripe price available.')

      // A failed price rotation must never charge an old price.
      const price = await stripe.prices.retrieve(productInfo.providerPriceId)
      if (!price.active || price.unit_amount !== unitPriceCents || price.currency !== reservation.currency
        || price.recurring?.interval !== interval || price.recurring.interval_count !== 1)
        throw new Error('Stripe price does not match the reserved offer.')

      const origin = normalizedAppUrl(isProductionEnv() ? process.env.APP_URL : params.origin || process.env.APP_URL)
      const prefix = params.localePrefix || ''
      const successUrl = `${origin}${prefix}/trees/${cleanSlug}?ok=adopted`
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

      const customer = await Payment.getOrCreateCustomer(userPayer)
      const metadata = {
        tree_adoption_id: String(adoptionId),
        tree_offering_id: String(offeringId),
        farm_id: String(farmId),
        user_id: String(params.user.id),
        type: 'tree_adoption',
        owner_type: 'tree_adoption',
        owner_id: String(adoptionId),
      }
      const session = await manageCheckout.create(
        { id: params.user.id, stripe_id: customer.id },
        {
          mode: 'subscription',
          locale: prefix === '/de' ? 'de' : prefix === '/nl' ? 'nl' : 'en',
          allowed_payment_method_types: ['card'],
          adaptive_pricing: { enabled: false },
          expires_at: Math.floor(Date.now() / 1000) + 31 * 60,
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
        { idempotencyKey: stacksIdempotencyKey('tree-adoption.checkout', reservation.uuid) },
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
      log.error(`[trees/billing] Stripe Checkout failed for adoption ${adoptionId}: ${err instanceof Error ? err.name : 'provider error'}`)
      await db.updateTable('tree_adoptions').set({ status: 'canceled', canceled_at: new Date().toISOString() })
        .where('id', '=', adoptionId).where('status', '=', 'pending').execute()
      return { ok: false, code: 'checkout_failed', message: 'Could not start Stripe checkout session.' }
    }
  }

  // Local Stacks ledger activation (used when Stripe keys are not configured).
  await syncOfferingPaymentProduct(offeringId)
  const localNow = new Date()
  const localNowIso = localNow.toISOString()
  const periodEndIso = addBillingPeriod(localNow, interval).toISOString()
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
      last_used_at: localNowIso,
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
      started_at: localNowIso,
      updated_at: localNowIso,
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

  safePublishHoldingEvent(farmId, 'tree.adopted', {
    adoptionId,
    offeringId,
    offeringName: String(offering.name ?? ''),
    quantity,
    billingMode: 'local',
  })

  await queueTreeAdoptionActivatedEmails(adoptionId)

  return {
    ok: true,
    mode: 'local',
    adoptionId,
    subscriptionId,
    shipmentsScheduled,
  }
}

export async function cancelTreeAdoptionForUser(userId: number, adoptionId: number): Promise<'canceled' | 'canceling' | 'not_found' | 'unavailable'> {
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

  if (adoption.billing_mode === 'stripe') {
    if (!treeBillingStatus().stripeConfigured)
      return 'unavailable'
    try {
      if (isPending && adoption.provider_checkout_session_id) {
        const expired = await stripe.checkout.sessions.expire(String(adoption.provider_checkout_session_id), {}, {
          idempotencyKey: stacksIdempotencyKey('tree-adoption.expire', String(adoption.provider_checkout_session_id)),
        })
        if (expired.status !== 'expired')
          return 'unavailable'
      }
      else if (!isPending && providerSubId) {
        await Payment.cancelSubscription(providerSubId, { atPeriodEnd: true })
      }
      else {
        return 'unavailable'
      }
    }
    catch {
      return 'unavailable'
    }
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

  safePublishHoldingEvent(Number(adoption.farm_id), 'tree.adoption_canceled', {
    adoptionId,
    offeringId: Number(adoption.tree_offering_id),
    status: nextStatus,
  })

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
  if (adoption.billing_mode === 'stripe') {
    if (!providerSubId || !treeBillingStatus().stripeConfigured)
      return false
    try {
      await manageSubscription.resume(providerSubId)
    }
    catch {
      return false
    }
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

  safePublishHoldingEvent(Number(adoption.farm_id), 'tree.adoption_resumed', {
    adoptionId,
    offeringId: Number(adoption.tree_offering_id),
  })

  return true
}

export async function createBillingPortalForUser(userId: number, returnUrl: string): Promise<{ ok: true, url: string } | { ok: false, message: string }> {
  const status = treeBillingStatus()
  if (!status.stripeConfigured)
    return { ok: false, message: status.issue || 'Stripe billing portal is not configured on this server.' }

  const user = await db.selectFrom('users').select(['id', 'stripe_id']).where('id', '=', userId).executeTakeFirst() as { id: number, stripe_id?: string | null } | undefined
  if (!user?.stripe_id)
    return { ok: false, message: 'No Stripe customer record is linked to this account yet.' }

  try {
    const session = await Payment.billingPortal(String(user.stripe_id), { returnUrl })
    return { ok: true, url: session.url }
  }
  catch {
    log.warn('[trees/billing] Stripe billing portal unavailable.')
    return { ok: false, message: 'Stripe billing portal unavailable.' }
  }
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
    if (!adoption || adoption.billing_mode !== 'stripe' || adoption.provider_checkout_session_id !== outcome.sessionId
      || adoption.status !== 'pending' || outcome.mode !== 'subscription')
      return { handled: false }

    const now = new Date().toISOString()
    if (outcome.status === 'paid') {
      if (!outcome.subscriptionId || outcome.session.payment_status !== 'paid'
        || outcome.amountTotal !== Number(adoption.unit_price_cents) * Number(adoption.quantity) || outcome.currency !== adoption.currency)
        return { handled: false }

      // Never turn a transient provider outage into a synthetic paid subscription.
      // The webhook dispatcher has already fetched and synced this subscription.
      const synced = await db.selectFrom('subscriptions').select(['id', 'user_id', 'provider_status'])
        .where('provider_id', '=', outcome.subscriptionId).executeTakeFirst()
      if (!synced || Number(synced.user_id) !== Number(adoption.user_id) || !subscriptionGrantsAccess(String(synced.provider_status)))
        throw new Error('Stripe subscription is not active for this buyer.')
      const localSubId = Number(synced.id)

      const offering = await db
        .selectFrom('tree_offerings')
        .select(['id', 'farm_id', 'name', 'shipments_per_year', 'harvest_months', 'box_weight_kg', 'billing_interval'])
        .where('id', '=', Number(adoption.tree_offering_id))
        .executeTakeFirst() as Record<string, unknown> | undefined

      const interval = offering?.billing_interval === 'month' ? 'month' : 'year'
      const periodEndIso = addBillingPeriod(new Date(), interval).toISOString()
      const collectedShipping = outcome.shipping
      const shippingName = collectedShipping?.name?.slice(0, 120) || String(adoption.shipping_name ?? '').trim() || null
      const shippingAddress = collectedShipping?.formatted.slice(0, 500) || String(adoption.shipping_address ?? '').trim() || null

      if (!offering)
        throw new Error('Cannot schedule a shipment for a missing tree.')
      const activated = await inTransaction(async (trx) => {
        const updated = await trx
          .updateTable('tree_adoptions')
          .set({
            status: 'active',
            billing_mode: 'stripe',
            subscription_id: localSubId,
            provider_subscription_id: outcome.subscriptionId,
            shipping_name: shippingName,
            shipping_address: shippingAddress,
            started_at: String(adoption.started_at || now),
            current_period_end: String(adoption.current_period_end || periodEndIso),
            updated_at: now,
          })
          .where('id', '=', adoptionId)
          .where('status', '=', 'pending')
          .returning('id')
          .executeTakeFirst()

        if (!updated)
          return false
        await ensureInitialShipmentsForAdoption(adoptionId, {
          id: Number(offering.id),
          farm_id: Number(offering.farm_id),
          shipments_per_year: Number(offering.shipments_per_year ?? 2),
          harvest_months: String(offering.harvest_months ?? ''),
          box_weight_kg: offering.box_weight_kg != null ? Number(offering.box_weight_kg) : null,
        }, trx)
        return true
      }, sqliteWriteOptions())
      if (!activated)
        return { handled: false }

      const txProviderId = outcome.paymentIntentId || outcome.sessionId
      await tryRecordPaymentTransaction({
        name: String(offering?.name ?? `Tree adoption #${adoptionId}`),
        description: 'Stripe tree adoption checkout',
        amount: Number(outcome.amountTotal ?? adoption.unit_price_cents ?? 0),
        type: 'subscription',
        provider_id: txProviderId,
        user_id: Number(adoption.user_id),
      })

      safePublishHoldingEvent(Number(offering.farm_id), 'tree.adopted', {
        adoptionId,
        offeringId: Number(offering.id),
        offeringName: String(offering.name ?? ''),
        billingMode: 'stripe',
      })
      await queueTreeAdoptionActivatedEmails(adoptionId)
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

  const invOutcome = invoiceOutcome(event)
  if (invOutcome) {
    if (!invOutcome.subscriptionId)
      return { handled: false }

    const adoption = await db
      .selectFrom('tree_adoptions')
      .selectAll()
      .where('provider_subscription_id', '=', invOutcome.subscriptionId)
      .executeTakeFirst() as Record<string, unknown> | undefined
    if (!adoption || adoption.billing_mode !== 'stripe' || adoption.status === 'canceled' || invOutcome.billingReason === 'subscription_create')
      return { handled: false }

    const adoptionId = Number(adoption.id)
    const now = new Date().toISOString()

    if (invOutcome.status === 'payment_failed') {
      await db
        .updateTable('tree_adoptions')
        .set({ status: 'past_due', updated_at: now })
        .where('id', '=', adoptionId)
        .execute()
      if (adoption.subscription_id) {
        await db.updateTable('subscriptions').set({ provider_status: 'past_due' }).where('id', '=', Number(adoption.subscription_id)).execute()
      }
      return { handled: true, adoptionId }
    }

    // `invoice.paid`: restore active status, record transaction, and schedule next cycle's harvest boxes on renewals.
    const offering = await db
      .selectFrom('tree_offerings')
      .select(['id', 'farm_id', 'name', 'shipments_per_year', 'harvest_months', 'box_weight_kg', 'billing_interval'])
      .where('id', '=', Number(adoption.tree_offering_id))
      .executeTakeFirst() as Record<string, unknown> | undefined

    const periodEndIso = invOutcome.periodEnd
      ?? addBillingPeriod(new Date(), offering?.billing_interval === 'month' ? 'month' : 'year').toISOString()

    await db
      .updateTable('tree_adoptions')
      .set({
        status: Boolean(adoption.cancel_at_period_end) ? 'canceling' : 'active',
        current_period_end: periodEndIso,
        updated_at: now,
      })
      .where('id', '=', adoptionId)
      .execute()

    await tryRecordPaymentTransaction({
      name: String(offering?.name ?? `Tree adoption #${adoptionId}`),
      description: invOutcome.billingReason === 'subscription_cycle' ? 'Stripe subscription renewal' : 'Stripe invoice payment',
      amount: Number(invOutcome.amountPaid ?? adoption.unit_price_cents ?? 0),
      type: 'subscription',
      provider_id: invOutcome.invoiceId,
      user_id: Number(adoption.user_id),
    })

    if (offering && invOutcome.billingReason === 'subscription_cycle') {
      const renewalDate = invOutcome.periodStart ? new Date(invOutcome.periodStart) : new Date()
      await scheduleRenewalShipmentsForAdoption(adoptionId, {
        id: Number(offering.id),
        farm_id: Number(offering.farm_id),
        shipments_per_year: Number(offering.shipments_per_year ?? 2),
        harvest_months: String(offering.harvest_months ?? ''),
        box_weight_kg: offering.box_weight_kg != null ? Number(offering.box_weight_kg) : null,
      }, renewalDate)
    }

    return { handled: true, adoptionId }
  }

  if (event.type === 'customer.subscription.updated' || event.type === 'customer.subscription.deleted') {
    const sub = event.data.object as Stripe.Subscription
    const adoptionId = adoptionIdFromMetadata(sub.metadata as Record<string, string | undefined>)
    const adoption = adoptionId
      ? await db.selectFrom('tree_adoptions').selectAll().where('id', '=', adoptionId).executeTakeFirst() as Record<string, unknown> | undefined
      : await db.selectFrom('tree_adoptions').selectAll().where('provider_subscription_id', '=', sub.id).executeTakeFirst() as Record<string, unknown> | undefined
    if (!adoption || adoption.provider_subscription_id !== sub.id || adoption.billing_mode !== 'stripe' || adoption.status === 'canceled')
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
  Payment.onInvoice({
    paid: async (event) => { await applyTreeStripeEvent(event) },
    paymentFailed: async (event) => { await applyTreeStripeEvent(event) },
  })
}

// Stacks automatically syncs subscriptions before calling handlers. Scope events
// first so an unrelated Stripe product cannot create a local subscription.
async function belongsToTreeCheckout(event: Stripe.Event): Promise<boolean> {
  if (isProductionEnv() && !event.livemode)
    return false
  const outcome = checkoutOutcome(event)
  if (outcome) {
    const id = adoptionIdFromMetadata(outcome.metadata, outcome.reference)
    if (!id || outcome.mode !== 'subscription' || outcome.status === 'processing')
      return false
    const row = await db.selectFrom('tree_adoptions').selectAll()
      .where('id', '=', id).where('billing_mode', '=', 'stripe')
      .where('provider_checkout_session_id', '=', outcome.sessionId).executeTakeFirst()
    if (!row)
      return false
    const buyer = await db.selectFrom('users').select(['stripe_id']).where('id', '=', Number(row.user_id)).executeTakeFirst()
    if (!buyer?.stripe_id || buyer.stripe_id !== outcome.customerId)
      return false
    return outcome.status !== 'paid' || Boolean(outcome.subscriptionId && outcome.session.payment_status === 'paid'
      && outcome.amountTotal === Number(row.unit_price_cents) * Number(row.quantity) && outcome.currency === row.currency)
  }
  const subscriptionId = event.type === 'customer.subscription.updated' || event.type === 'customer.subscription.deleted'
    ? event.data.object.id
    : invoiceOutcome(event)?.subscriptionId
  return Boolean(subscriptionId && await db.selectFrom('tree_adoptions').select(['id'])
    .where('billing_mode', '=', 'stripe').where('provider_subscription_id', '=', subscriptionId).executeTakeFirst())
}

export async function processTreeStripeWebhook(rawPayload: string, signature: string, secret: string) {
  let event: Stripe.Event
  try {
    event = await Payment.webhook.constructEvent(rawPayload, signature, secret)
  }
  catch {
    return { success: false as const, statusCode: 400, error: 'Invalid Stripe signature.' }
  }
  try {
    if (!await belongsToTreeCheckout(event))
      return { success: true as const, eventType: event.type, duplicate: false }
    registerTreeStripeWebhookHandlers()
    const result = await Payment.webhook.handleWebhookEvent(event)
    if (result.errors?.length)
      throw new Error('Stripe event could not be applied.')
    return { success: true as const, eventType: event.type, duplicate: Boolean(result.duplicate) }
  }
  catch {
    log.error(`[trees/billing] Retry required for Stripe event ${event.id}`)
    return { success: false as const, statusCode: 500, error: 'Could not apply Stripe event.' }
  }
}

export interface TreeReconciliationSummary {
  expiredPending: number
  finalizedCanceling: number
  stripeChecked: number
  stripeRepaired: number
  adoptionsSynced: number
}

/**
 * Daily maintenance and Stripe drift reconciliation for tree adoptions:
 * 1. Expires abandoned pending checkouts older than STALE_PENDING_CHECKOUT_MS.
 * 2. Transitions canceling adoptions whose billing period has ended to canceled.
 * 3. When Stripe is configured, runs `@stacksjs/payments` `reconcileStripeSubscriptions`
 *    and mirrors repaired subscription states onto matching `tree_adoptions` rows.
 */
export async function reconcileTreeSubscriptions(now = new Date()): Promise<TreeReconciliationSummary> {
  const nowIso = now.toISOString()
  const staleBeforeIso = new Date(now.getTime() - STALE_PENDING_CHECKOUT_MS).toISOString()

  let expiredPending = 0
  let finalizedCanceling = 0
  let stripeChecked = 0
  let stripeRepaired = 0
  let adoptionsSynced = 0

  const stalePending = await db
    .selectFrom('tree_adoptions')
    .select(['id'])
    .where('status', '=', 'pending')
    .where('provider_checkout_session_id', 'is', null)
    .where('created_at', '<', staleBeforeIso)
    .execute()

  for (const row of stalePending) {
    await db
      .updateTable('tree_adoptions')
      .set({ status: 'canceled', canceled_at: nowIso, updated_at: nowIso })
      .where('id', '=', Number(row.id))
      .where('status', '=', 'pending')
      .execute()
    expiredPending++
  }

  const endedCanceling = await db
    .selectFrom('tree_adoptions')
    .select(['id', 'subscription_id'])
    .where('status', '=', 'canceling')
    .where('current_period_end', 'is not', null)
    .where('current_period_end', '<=', nowIso)
    .execute()

  for (const row of endedCanceling) {
    await db
      .updateTable('tree_adoptions')
      .set({ status: 'canceled', canceled_at: nowIso, updated_at: nowIso })
      .where('id', '=', Number(row.id))
      .where('status', '=', 'canceling')
      .execute()
    if (row.subscription_id) {
      await db
        .updateTable('subscriptions')
        .set({ provider_status: 'canceled', ends_at: nowIso })
        .where('id', '=', Number(row.subscription_id))
        .execute()
    }
    finalizedCanceling++
  }

  if (treeBillingStatus().stripeConfigured) {
    const result = await reconcileStripeSubscriptions({ sinceDays: 7 })
    stripeChecked = result.checked
    stripeRepaired = result.repaired.length

    for (const repaired of result.repaired) {
      const adoption = await db
        .selectFrom('tree_adoptions')
        .selectAll()
        .where('provider_subscription_id', '=', repaired.providerId)
        .executeTakeFirst() as Record<string, unknown> | undefined
      if (!adoption)
        continue

      const grantsAccess = subscriptionGrantsAccess(repaired.status)
      const cancelAtEnd = Boolean(repaired.endsAt) || Boolean(adoption.cancel_at_period_end)
      let nextStatus: 'active' | 'past_due' | 'canceling' | 'canceled'
      if (repaired.status === 'canceled' || repaired.status === 'incomplete_expired')
        nextStatus = 'canceled'
      else if (repaired.status === 'past_due' || repaired.status === 'unpaid')
        nextStatus = 'past_due'
      else if (grantsAccess && cancelAtEnd)
        nextStatus = 'canceling'
      else
        nextStatus = grantsAccess ? 'active' : 'canceled'

      if (adoption.status !== nextStatus) {
        await db
          .updateTable('tree_adoptions')
          .set({
            status: nextStatus,
            cancel_at_period_end: cancelAtEnd || nextStatus === 'canceled',
            current_period_end: repaired.endsAt ? repaired.endsAt.toISOString() : (adoption.current_period_end ? String(adoption.current_period_end) : null),
            canceled_at: nextStatus === 'canceled' ? nowIso : null,
            updated_at: nowIso,
          })
          .where('id', '=', Number(adoption.id))
          .execute()
        adoptionsSynced++
      }
    }
  }

  return {
    expiredPending,
    finalizedCanceling,
    stripeChecked,
    stripeRepaired,
    adoptionsSynced,
  }
}
