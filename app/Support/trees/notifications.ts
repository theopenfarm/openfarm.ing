import type { TreeAdoptionEmailMessage } from '../../Mail/TreeAdoptionEmails'
import type { SiteLocale } from '../translations'
import { db } from '@stacksjs/database'
import { log } from '@stacksjs/logging'
import { job } from '@stacksjs/queue'
import {
  composeTreeAdoptionConfirmation,
  composeTreeJournalUpdateEmail,
  composeTreeNewSubscriberNotice,
  composeTreeShipmentDispatchedEmail,
} from '../../Mail/TreeAdoptionEmails'
import { savedAccountLocale } from '../account-preferences'
import { createInboxNotification, getNotificationSnoozeUntil, isChannelEnabledForUser } from '../notifications/inbox'
import { sendPushToUser } from '../notifications/push'
import { publishHoldingEvent } from '../realtime/stream-hub'
import { fillPlaceholders, translationsFor } from '../translations'
import { formatTreeAmount } from './billing'

type TreeNoticeCopy = ReturnType<typeof translationsFor>['treeNotices']

function certificateCodeFor(adoptionId: number): string {
  return `OF-TREE-${String(adoptionId).padStart(5, '0')}`
}

/** The language somebody uses their account in. */
async function readerLocale(userId: unknown): Promise<SiteLocale> {
  return await savedAccountLocale(Number(userId)) ?? 'en'
}

async function deliverTreeInboxAndPush(params: {
  userId: number
  type: string
  /** Written in the language the recipient chose. */
  text: (copy: TreeNoticeCopy) => { title: string, body: string }
  farmId: number
  farmName: string
  href: string
  sourceKey: string
  publishToHolding?: boolean
}): Promise<void> {
  if (!Number.isSafeInteger(params.userId) || params.userId <= 0)
    return
  try {
    const { title, body } = params.text(translationsFor(await readerLocale(params.userId)).treeNotices)
    if (await isChannelEnabledForUser(params.userId, 'in_app', 'operations')) {
      await createInboxNotification(params.userId, {
        type: params.type,
        category: 'operations',
        severity: 'info',
        title,
        body,
        farmId: params.farmId,
        farmName: params.farmName,
        href: params.href,
        sourceKey: params.sourceKey,
      })
    }
    if (!getNotificationSnoozeUntil(params.userId) && await isChannelEnabledForUser(params.userId, 'push', 'operations')) {
      await sendPushToUser(params.userId, {
        title,
        body,
        url: params.href,
        tag: params.sourceKey,
        severity: 'info',
        category: 'operations',
      })
    }
    if (params.publishToHolding) {
      publishHoldingEvent(params.farmId, 'notification.created', {
        title,
        body,
        href: params.href,
        severity: 'info',
        category: 'operations',
        requiredScope: 'fields:write',
      })
    }
  }
  catch (err) {
    log.warn(`[trees/notifications] inbox/push delivery failed for user ${params.userId}: ${err instanceof Error ? err.message : String(err)}`)
  }
}

async function enqueueTreeEmail(to: string, message: TreeAdoptionEmailMessage): Promise<boolean> {
  const email = to.trim()
  if (!email)
    return false
  try {
    await job('SendTreeAdoptionEmail', {
      to: email,
      subject: message.subject,
      text: message.text,
      html: message.html,
    }).dispatch()
    return true
  }
  catch (err) {
    log.warn(`[trees/notifications] could not queue email to ${email}: ${err instanceof Error ? err.message : String(err)}`)
    return false
  }
}

/**
 * Queues confirmation mail to the adopter and a new-subscriber notice to the
 * holding owner after an adoption activates (local or Stripe Checkout).
 */
export async function queueTreeAdoptionActivatedEmails(adoptionId: number): Promise<number> {
  try {
    const adoption = await db
      .selectFrom('tree_adoptions')
      .selectAll()
      .where('id', '=', adoptionId)
      .executeTakeFirst() as Record<string, unknown> | undefined
    if (!adoption)
      return 0

    const [offering, farm, adopter] = await Promise.all([
      db.selectFrom('tree_offerings').selectAll().where('id', '=', Number(adoption.tree_offering_id)).executeTakeFirst() as Promise<Record<string, unknown> | undefined>,
      db.selectFrom('farms').select(['id', 'name', 'user_id']).where('id', '=', Number(adoption.farm_id)).executeTakeFirst() as Promise<Record<string, unknown> | undefined>,
      db.selectFrom('users').select(['id', 'name', 'email']).where('id', '=', Number(adoption.user_id)).executeTakeFirst() as Promise<Record<string, unknown> | undefined>,
    ])
    if (!offering || !farm || !adopter?.email)
      return 0

    const currency = String(adoption.currency || offering.currency || 'eur')
    const unitPriceCents = Number(adoption.unit_price_cents ?? offering.price_cents ?? 0)
    const quantity = Math.max(1, Number(adoption.quantity ?? 1))
    const interval = adoption.billing_interval === 'month' || offering.billing_interval === 'month' ? 'month' : 'year'
    const [adopterLocale, ownerLocale] = await Promise.all([readerLocale(adopter.id), readerLocale(farm.user_id)])
    const ownerPrice = formatTreeAmount(unitPriceCents, currency, ownerLocale)
    const certificateCode = certificateCodeFor(adoptionId)

    let queued = 0
    const confirmMsg = await composeTreeAdoptionConfirmation({
      locale: adopterLocale,
      adopterName: String(adopter.name ?? ''),
      treeName: String(offering.name ?? ''),
      treeSlug: String(offering.slug ?? ''),
      farmName: String(farm.name ?? ''),
      cultivar: offering.cultivar ? String(offering.cultivar) : null,
      certificateCode,
      quantity,
      formattedPrice: formatTreeAmount(unitPriceCents, currency, adopterLocale),
      billingInterval: interval,
      shipmentsPerYear: Number(adoption.shipments_per_year ?? offering.shipments_per_year ?? 2),
      harvestMonths: offering.harvest_months ? String(offering.harvest_months) : null,
      adoptionNickname: adoption.tree_nickname ? String(adoption.tree_nickname) : null,
    })
    if (await enqueueTreeEmail(String(adopter.email), confirmMsg))
      queued++

    const treeName = String(offering.name ?? '')
    const farmName = String(farm.name ?? '')
    const farmId = Number(farm.id)
    await deliverTreeInboxAndPush({
      userId: Number(adopter.id),
      type: 'tree.adopted',
      text: copy => ({ title: fillPlaceholders(copy.adopted, { tree: treeName }), body: fillPlaceholders(copy.adoptedBody, { farm: farmName, code: certificateCode }) }),
      farmId,
      farmName,
      href: '/my-trees',
      sourceKey: `tree.adopted:${adoptionId}:adopter`,
    })

    if (farm.user_id) {
      const owner = await db
        .selectFrom('users')
        .select(['email'])
        .where('id', '=', Number(farm.user_id))
        .executeTakeFirst()
      const farmerEmail = owner?.email ? String(owner.email).trim() : ''
      if (farmerEmail && farmerEmail.toLowerCase() !== String(adopter.email).trim().toLowerCase()) {
        const farmerMsg = await composeTreeNewSubscriberNotice({
          locale: ownerLocale,
          farmId,
          farmName,
          treeName,
          adopterName: String(adopter.name ?? ''),
          adopterEmail: String(adopter.email ?? ''),
          certificateCode,
          quantity,
          formattedPrice: ownerPrice,
          billingInterval: interval,
          shippingAddress: adoption.shipping_address ? String(adoption.shipping_address) : null,
        })
        if (await enqueueTreeEmail(farmerEmail, farmerMsg))
          queued++
        await deliverTreeInboxAndPush({
          userId: Number(farm.user_id),
          type: 'tree.new_subscriber',
          text: copy => ({
            title: fillPlaceholders(copy.subscriber, { tree: treeName }),
            body: fillPlaceholders(interval === 'month' ? copy.subscriberMonth : copy.subscriberYear, { person: String(adopter.name || adopter.email), count: quantity, price: ownerPrice }),
          }),
          farmId,
          farmName,
          href: `/dashboard/trees?farm=${farmId}`,
          sourceKey: `tree.adopted:${adoptionId}:owner`,
          publishToHolding: true,
        })
      }
    }
    return queued
  }
  catch (err) {
    log.warn(`[trees/notifications] activation email lookup failed: ${err instanceof Error ? err.message : String(err)}`)
    return 0
  }
}

/**
 * Notifies all active/canceling adopters of a tree when the farmer posts a new
 * seasonal journal update.
 */
export async function queueTreeJournalUpdateEmails(updateId: number): Promise<number> {
  try {
    const update = await db
      .selectFrom('tree_updates')
      .selectAll()
      .where('id', '=', updateId)
      .executeTakeFirst() as Record<string, unknown> | undefined
    if (!update)
      return 0

    const [offering, farm, adoptions] = await Promise.all([
      db.selectFrom('tree_offerings').select(['id', 'name', 'slug']).where('id', '=', Number(update.tree_offering_id)).executeTakeFirst() as Promise<Record<string, unknown> | undefined>,
      db.selectFrom('farms').select(['id', 'name']).where('id', '=', Number(update.farm_id)).executeTakeFirst() as Promise<Record<string, unknown> | undefined>,
      db.selectFrom('tree_adoptions').select(['user_id']).where('tree_offering_id', '=', Number(update.tree_offering_id)).where('status', 'in', ['active', 'canceling']).execute(),
    ])
    if (!offering || !farm || adoptions.length === 0)
      return 0

    const userIds = [...new Set(adoptions.map(a => Number(a.user_id)))]
    const users = await db.selectFrom('users').select(['id', 'name', 'email']).where('id', 'in', userIds).execute()
    let queued = 0
    for (const user of users) {
      if (!user.email)
        continue
      const locale = await readerLocale(user.id)
      const stage = String(update.stage ?? '')
      const msg = await composeTreeJournalUpdateEmail({
        locale,
        adopterName: String(user.name ?? ''),
        treeName: String(offering.name ?? ''),
        treeSlug: String(offering.slug ?? ''),
        farmName: String(farm.name ?? ''),
        seasonLabel: (translationsFor(locale).trees.stage as Record<string, string>)[stage] ?? stage.replace(/_/g, ' '),
        title: String(update.title ?? ''),
        body: String(update.body ?? ''),
        canopyHealthPct: update.canopy_health_pct != null ? Number(update.canopy_health_pct) : null,
        rainfallMm: update.rainfall_mm != null ? Number(update.rainfall_mm) : null,
      })
      if (await enqueueTreeEmail(String(user.email), msg))
        queued++
      await deliverTreeInboxAndPush({
        userId: Number(user.id),
        type: 'tree.journal_update',
        text: copy => ({ title: fillPlaceholders(copy.update, { tree: String(offering.name ?? '') }), body: `${String(update.title ?? '')} (${String(farm.name ?? '')})` }),
        farmId: Number(farm.id),
        farmName: String(farm.name ?? ''),
        href: offering.slug ? `/trees/${String(offering.slug)}` : '/my-trees',
        sourceKey: `tree.update:${updateId}:user:${Number(user.id)}`,
      })
    }
    return queued
  }
  catch (err) {
    log.warn(`[trees/notifications] journal update email lookup failed: ${err instanceof Error ? err.message : String(err)}`)
    return 0
  }
}

/**
 * Notifies an adopter when their harvest shipment box transitions to shipped.
 */
export async function queueTreeShipmentDispatchedEmail(shipmentId: number): Promise<boolean> {
  try {
    const shipment = await db
      .selectFrom('tree_shipments')
      .selectAll()
      .where('id', '=', shipmentId)
      .executeTakeFirst() as Record<string, unknown> | undefined
    if (!shipment)
      return false

    const adoption = await db
      .selectFrom('tree_adoptions')
      .select(['id', 'user_id', 'tree_offering_id', 'farm_id'])
      .where('id', '=', Number(shipment.tree_adoption_id))
      .executeTakeFirst() as Record<string, unknown> | undefined
    if (!adoption)
      return false

    const [offering, farm, adopter] = await Promise.all([
      db.selectFrom('tree_offerings').select(['id', 'name', 'slug']).where('id', '=', Number(adoption.tree_offering_id)).executeTakeFirst() as Promise<Record<string, unknown> | undefined>,
      db.selectFrom('farms').select(['id', 'name']).where('id', '=', Number(adoption.farm_id)).executeTakeFirst() as Promise<Record<string, unknown> | undefined>,
      db.selectFrom('users').select(['id', 'name', 'email']).where('id', '=', Number(adoption.user_id)).executeTakeFirst() as Promise<Record<string, unknown> | undefined>,
    ])
    if (!offering || !farm || !adopter?.email)
      return false

    const msg = await composeTreeShipmentDispatchedEmail({
      locale: await readerLocale(adopter.id),
      adopterName: String(adopter.name ?? ''),
      treeName: String(offering.name ?? ''),
      treeSlug: String(offering.slug ?? ''),
      farmName: String(farm.name ?? ''),
      seasonLabel: String(shipment.season_label ?? ''),
      boxWeightKg: shipment.weight_kg != null ? Number(shipment.weight_kg) : null,
      carrier: shipment.carrier ? String(shipment.carrier) : null,
      trackingNumber: shipment.tracking_code ? String(shipment.tracking_code) : null,
      tastingNotes: shipment.notes ? String(shipment.notes) : null,
    })
    const ok = await enqueueTreeEmail(String(adopter.email), msg)
    const shipmentMeta = [
      String(shipment.season_label ?? ''),
      shipment.carrier ? String(shipment.carrier) : '',
      shipment.tracking_code ? String(shipment.tracking_code) : '',
    ].filter(Boolean).join(' · ')
    await deliverTreeInboxAndPush({
      userId: Number(adopter.id),
      type: 'tree.shipment_dispatched',
      text: copy => ({ title: fillPlaceholders(copy.shipped, { tree: String(offering.name ?? '') }), body: shipmentMeta || String(farm.name ?? '') }),
      farmId: Number(farm.id),
      farmName: String(farm.name ?? ''),
      href: '/my-trees',
      sourceKey: `tree.shipment:${shipmentId}`,
    })
    return ok
  }
  catch (err) {
    log.warn(`[trees/notifications] shipment email lookup failed: ${err instanceof Error ? err.message : String(err)}`)
    return false
  }
}
