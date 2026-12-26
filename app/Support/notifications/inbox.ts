import type { AlertFacts } from '../../Mail/SecurityAlertEmail'
import type { SiteLocale } from '../translations'
import { db } from '@stacksjs/database'
import { log } from '@stacksjs/logging'
import type { PreferenceChannel } from '@stacksjs/notifications'
import {
  bulkSetPreferences,
  getNotificationPreferences,
  useDatabase,
} from '@stacksjs/notifications'
import { savedAccountLocale } from '../account-preferences'
import { accessibleFarmsFor, detectionTotals, hasHoldingScopePermission, scopedFieldIds } from '../dashboard'
import { publishHoldingEvent } from '../realtime/stream-hub'
import { DURESS_THREAT } from '../security/incident-record'
import { opsKvDeleteKeys, opsKvGet, opsKvSet } from '../sqlite-kv'
import { hasFarmPermission, isGrantExpired, listTeamGrants } from '../team/access'
import { countText, fillPlaceholders, translationsFor } from '../translations'
import { getAlertRoutingRule, quietHoursEnd } from './alert-routing'
import { enqueueDelivery } from './outbox'
import { countPushDevices } from './push'

/**
 * Durable multi-channel notification center built on Stacks' native
 * `@stacksjs/notifications` (`notifications` + `notification_preferences` tables),
 * unified with Open Farming's email outbox, browser/device push outbox, and live
 * holding SSE stream.
 */

export const NOTIFICATION_CATEGORIES = ['findings', 'security', 'herding', 'weather', 'operations'] as const
export type NotificationCategory = typeof NOTIFICATION_CATEGORIES[number]

export const NOTIFICATION_CHANNELS = ['in_app', 'email', 'push'] as const
export type NotificationPreferenceChannel = typeof NOTIFICATION_CHANNELS[number]

export type NotificationSeverity = 'critical' | 'high' | 'medium' | 'info'

export interface InboxItem {
  id: number
  userId: number
  type: string
  category: NotificationCategory
  severity: NotificationSeverity
  title: string
  body: string
  farmId: number | null
  farmName: string
  href: string
  sourceKey: string | null
  readAt: string | null
  createdAt: string
}

export type NotificationPreferenceMatrix = Record<NotificationCategory, Record<NotificationPreferenceChannel, boolean>>

export interface HoldingAttentionItem {
  farmId: number
  farmName: string
  openFindings: number
  highFindings: number
  openIncidents: number
  detectionsHref: string
  highDetectionsHref: string
  securityHref: string
}

export interface DeliveryReceiptRow {
  id: number
  channel: string
  recipient: string
  subject: string
  status: string
  error: string | null
  sentAt: string
}

const NS_SNOOZE = 'notifications:snooze'

/** Returns ISO expiry timestamp if routine notifications are currently snoozed for `userId`, else null. */
export function getNotificationSnoozeUntil(userId: number, now = new Date()): string | null {
  if (!Number.isSafeInteger(userId) || userId <= 0)
    return null
  const val = opsKvGet<{ untilIso?: string }>(NS_SNOOZE, String(userId), now.getTime())
  if (!val?.untilIso)
    return null
  return Date.parse(val.untilIso) > now.getTime() ? val.untilIso : null
}

/** Temporarily mutes non-life-safety email & push notifications for `minutes` (15..1440). */
export function setNotificationSnooze(userId: number, minutes: number, now = new Date()): string | null {
  if (!Number.isSafeInteger(userId) || userId <= 0)
    return null
  if (!Number.isFinite(minutes) || minutes <= 0) {
    opsKvDeleteKeys(NS_SNOOZE, [String(userId)])
    return null
  }
  const bounded = Math.max(15, Math.min(1440, Math.round(minutes)))
  const untilIso = new Date(now.getTime() + bounded * 60_000).toISOString()
  opsKvSet(NS_SNOOZE, String(userId), { untilIso }, bounded * 60, now.getTime())
  return untilIso
}

export function clearNotificationSnooze(userId: number): void {
  if (Number.isSafeInteger(userId) && userId > 0)
    opsKvDeleteKeys(NS_SNOOZE, [String(userId)])
}

/** Lists recent delivery receipts (email, push, live_activity) from Stacks' `notification_deliveries` table. */
export async function listRecentDeliveriesForUser(userId: number, limit = 15): Promise<DeliveryReceiptRow[]> {
  if (!Number.isSafeInteger(userId) || userId <= 0)
    return []
  try {
    const rows = await Promise.resolve(
      db.selectFrom('notification_deliveries')
        .select(['id', 'channel', 'recipient', 'subject', 'status', 'error', 'sent_at', 'created_at'])
        .where('user_id', '=', userId)
        .orderBy('id', 'desc')
        .limit(Math.max(1, Math.min(50, limit)))
        .execute() as Promise<Array<Record<string, unknown>>>,
    ).catch(() => [])
    return rows.map(r => ({
      id: Number(r.id),
      channel: String(r.channel ?? ''),
      recipient: String(r.recipient ?? ''),
      subject: String(r.subject ?? ''),
      status: String(r.status ?? ''),
      error: r.error ? String(r.error) : null,
      sentAt: String(r.sent_at ?? r.created_at ?? ''),
    }))
  }
  catch {
    return []
  }
}

/** Automatically marks matching unread finding notifications as read once those detections are resolved. */
export async function markFindingNotificationsReadForHolding(farmId: number, detectionIds: readonly number[]): Promise<number> {
  if (!Number.isSafeInteger(farmId) || farmId <= 0 || detectionIds.length === 0)
    return 0
  const idSet = new Set(detectionIds.map(Number).filter(n => Number.isSafeInteger(n) && n > 0))
  if (idSet.size === 0)
    return 0
  try {
    const unread = await Promise.resolve(
      db.selectFrom('notifications')
        .select(['id', 'data'])
        .where('type', '=', 'detection.high_severity')
        .where('read_at', 'is', null)
        .execute() as Promise<Array<{ id: unknown, data: unknown }>>,
    ).catch(() => [])
    const matchedIds: number[] = []
    for (const row of unread) {
      const dataStr = String(row.data ?? '')
      let parsed: Record<string, unknown> = {}
      try { parsed = JSON.parse(dataStr) as Record<string, unknown> }
      catch { continue }
      if (Number(parsed.farmId ?? 0) !== farmId)
        continue
      const sourceKey = String(parsed.sourceKey ?? '')
      const href = String(parsed.href ?? '')
      for (const detId of idSet) {
        if (sourceKey.endsWith(`:${detId}`) || href.includes(`#detection-${detId}-name`)) {
          matchedIds.push(Number(row.id))
          break
        }
      }
    }
    if (matchedIds.length === 0)
      return 0
    const nowIso = new Date().toISOString()
    for (let i = 0; i < matchedIds.length; i += 200) {
      await db.updateTable('notifications')
        .set({ read_at: nowIso, updated_at: nowIso } as never)
        .where('id', 'in', matchedIds.slice(i, i + 200))
        .execute()
    }
    return matchedIds.length
  }
  catch (error) {
    log.warn(`[notifications] failed auto-marking resolved finding notifications: ${error instanceof Error ? error.message : String(error)}`)
    return 0
  }
}

/** Automatically marks unread security-incident notifications as read when an incident is resolved or dismissed. */
export async function markIncidentNotificationsReadForHolding(farmId: number, incidentId: number): Promise<number> {
  if (!Number.isSafeInteger(farmId) || farmId <= 0 || !Number.isSafeInteger(incidentId) || incidentId <= 0)
    return 0
  try {
    const unread = await Promise.resolve(
      db.selectFrom('notifications')
        .select(['id', 'data'])
        .where('type', 'in', ['incident.created', 'incident.escalated'])
        .where('read_at', 'is', null)
        .execute() as Promise<Array<{ id: unknown, data: unknown }>>,
    ).catch(() => [])
    const matchedIds: number[] = []
    for (const row of unread) {
      let parsed: Record<string, unknown> = {}
      try { parsed = JSON.parse(String(row.data ?? '{}')) as Record<string, unknown> }
      catch { continue }
      if (Number(parsed.farmId ?? 0) !== farmId)
        continue
      if (Number(parsed.incidentId ?? 0) === incidentId)
        matchedIds.push(Number(row.id))
    }
    if (matchedIds.length === 0)
      return 0
    const nowIso = new Date().toISOString()
    await db.updateTable('notifications')
      .set({ read_at: nowIso, updated_at: nowIso } as never)
      .where('id', 'in', matchedIds)
      .execute()
    return matchedIds.length
  }
  catch {
    return 0
  }
}

function defaultPreferenceMatrix(): NotificationPreferenceMatrix {
  return {
    findings: { in_app: true, email: true, push: true },
    security: { in_app: true, email: true, push: true },
    herding: { in_app: true, email: true, push: true },
    weather: { in_app: true, email: true, push: true },
    operations: { in_app: true, email: true, push: true },
  }
}

function normalizeCategory(raw: unknown): NotificationCategory {
  const s = String(raw ?? '').trim().toLowerCase()
  return (NOTIFICATION_CATEGORIES as readonly string[]).includes(s) ? s as NotificationCategory : 'operations'
}

function normalizeSeverity(raw: unknown): NotificationSeverity {
  const s = String(raw ?? '').trim().toLowerCase()
  return s === 'critical' || s === 'high' || s === 'medium' || s === 'info' ? s : 'info'
}

function safeHref(raw: unknown): string {
  const s = String(raw ?? '').trim()
  if (s.startsWith('/') && !s.startsWith('//'))
    return s
  return '/dashboard/notifications'
}

/** Reads the user's per-category channel preferences from Stacks' `notification_preferences` table. */
export async function getUserNotificationPreferences(userId: number): Promise<NotificationPreferenceMatrix> {
  const matrix = defaultPreferenceMatrix()
  if (!Number.isSafeInteger(userId) || userId <= 0)
    return matrix
  try {
    const maps = await Promise.all(
      NOTIFICATION_CATEGORIES.map(async cat => [cat, await getNotificationPreferences(userId, cat)] as const),
    )
    for (const [cat, map] of maps) {
      if (map.has('database'))
        matrix[cat].in_app = map.get('database') !== false
      if (map.has('email'))
        matrix[cat].email = map.get('email') !== false
      if (map.has('push'))
        matrix[cat].push = map.get('push') !== false
    }
  }
  catch (error) {
    log.warn(`[notifications] failed reading preferences for user ${userId}: ${error instanceof Error ? error.message : String(error)}`)
  }
  return matrix
}

/** Persists the user's channel preferences matrix into Stacks' `notification_preferences` table. */
export async function saveUserNotificationPreferences(
  userId: number,
  updates: Partial<Record<NotificationCategory, Partial<Record<NotificationPreferenceChannel, boolean>>>>,
): Promise<NotificationPreferenceMatrix> {
  const current = await getUserNotificationPreferences(userId)
  const batch: Array<{ channel: PreferenceChannel, enabled: boolean, category: string }> = []
  for (const cat of NOTIFICATION_CATEGORIES) {
    const patch = updates[cat]
    for (const ch of NOTIFICATION_CHANNELS) {
      const next = patch && typeof patch[ch] === 'boolean' ? patch[ch]! : current[cat][ch]
      current[cat][ch] = next
      batch.push({ channel: ch === 'in_app' ? 'database' : ch, enabled: next, category: cat })
    }
  }
  await bulkSetPreferences(userId, batch)
  return current
}

/** Checks whether `channel` is enabled for `userId` and `category` (life-safety bypasses opt-outs). */
export async function isChannelEnabledForUser(
  userId: number,
  channel: NotificationPreferenceChannel,
  category: NotificationCategory,
  bypassPreferences = false,
): Promise<boolean> {
  if (bypassPreferences)
    return true
  const matrix = await getUserNotificationPreferences(userId)
  return matrix[category]?.[channel] !== false
}

function parseInboxRow(row: {
  id: number
  user_id: number
  type: string
  data: string
  read_at: string | null
  created_at: string
}): InboxItem {
  let parsed: Record<string, unknown> = {}
  try {
    parsed = JSON.parse(String(row.data || '{}')) as Record<string, unknown>
  }
  catch {
    parsed = {}
  }
  const farmIdRaw = Number(parsed.farmId ?? 0)
  return {
    id: Number(row.id),
    userId: Number(row.user_id),
    type: String(row.type || 'notification'),
    category: normalizeCategory(parsed.category),
    severity: normalizeSeverity(parsed.severity),
    title: String(parsed.title ?? parsed.subject ?? 'Notification').slice(0, 160),
    body: String(parsed.body ?? '').slice(0, 500),
    farmId: Number.isSafeInteger(farmIdRaw) && farmIdRaw > 0 ? farmIdRaw : null,
    farmName: String(parsed.farmName ?? '').slice(0, 120),
    href: safeHref(parsed.href),
    sourceKey: typeof parsed.sourceKey === 'string' && parsed.sourceKey ? parsed.sourceKey : null,
    readAt: row.read_at ? String(row.read_at) : null,
    createdAt: String(row.created_at || new Date().toISOString()),
  }
}

export async function listUserInbox(
  userId: number,
  options: { limit?: number, unreadOnly?: boolean, urgentOnly?: boolean, category?: NotificationCategory | null } = {},
): Promise<{ items: InboxItem[], unreadCount: number, urgentUnreadCount: number, totalCount: number, matchingCount: number, failed: boolean }> {
  if (!Number.isSafeInteger(userId) || userId <= 0)
    return { items: [], unreadCount: 0, urgentUnreadCount: 0, totalCount: 0, matchingCount: 0, failed: false }
  try {
    const raw = await useDatabase().getUserNotifications(userId)
    const parsed = raw.map(parseInboxRow)
    const unreadCount = parsed.filter(item => item.readAt === null).length
    const urgentUnreadCount = parsed.filter(item => item.readAt === null && (item.severity === 'critical' || item.severity === 'high')).length
    let filtered = parsed
    if (options.unreadOnly)
      filtered = filtered.filter(item => item.readAt === null)
    if (options.urgentOnly)
      filtered = filtered.filter(item => item.severity === 'critical' || item.severity === 'high')
    if (options.category)
      filtered = filtered.filter(item => item.category === options.category)
    const limit = Math.max(1, Math.min(100, options.limit ?? 50))
    return {
      items: filtered.slice(0, limit),
      unreadCount,
      urgentUnreadCount,
      totalCount: parsed.length,
      matchingCount: filtered.length,
      failed: false,
    }
  }
  catch (error) {
    log.warn(`[notifications] failed loading inbox for user ${userId}: ${error instanceof Error ? error.message : String(error)}`)
    return { items: [], unreadCount: 0, urgentUnreadCount: 0, totalCount: 0, matchingCount: 0, failed: true }
  }
}

export async function unreadInboxCount(userId: number): Promise<number> {
  if (!Number.isSafeInteger(userId) || userId <= 0)
    return 0
  try {
    return await useDatabase().unreadCount(userId)
  }
  catch {
    return 0
  }
}

export async function markInboxRead(userId: number, notificationId: number): Promise<void> {
  if (!Number.isSafeInteger(userId) || userId <= 0 || !Number.isSafeInteger(notificationId) || notificationId <= 0)
    return
  await useDatabase().markAsRead(notificationId, userId)
}

export async function markAllInboxRead(userId: number): Promise<void> {
  if (!Number.isSafeInteger(userId) || userId <= 0)
    return
  await useDatabase().markAllAsRead(userId)
}

export async function markCategoryInboxRead(userId: number, category: NotificationCategory): Promise<number> {
  if (!Number.isSafeInteger(userId) || userId <= 0)
    return 0
  const { items } = await listUserInbox(userId, { limit: 100, unreadOnly: true, category })
  if (items.length === 0)
    return 0
  const ids = items.map(i => i.id)
  const nowIso = new Date().toISOString()
  for (let i = 0; i < ids.length; i += 200) {
    await db.updateTable('notifications')
      .set({ read_at: nowIso, updated_at: nowIso } as never)
      .where('user_id', '=', userId)
      .where('id', 'in', ids.slice(i, i + 200))
      .execute()
  }
  return ids.length
}

export async function deleteInboxItem(userId: number, notificationId: number): Promise<void> {
  if (!Number.isSafeInteger(userId) || userId <= 0 || !Number.isSafeInteger(notificationId) || notificationId <= 0)
    return
  await useDatabase().deleteNotification(notificationId, userId)
}

export async function deleteReadInboxItems(userId: number): Promise<number> {
  if (!Number.isSafeInteger(userId) || userId <= 0)
    return 0
  const rows = await Promise.resolve(
    db.selectFrom('notifications')
      .select(['id'])
      .where('user_id', '=', userId)
      .where('read_at', 'is not', null)
      .execute() as Promise<Array<{ id: unknown }>>,
  ).catch(() => [])
  if (rows.length === 0)
    return 0
  await db.deleteFrom('notifications')
    .where('user_id', '=', userId)
    .where('read_at', 'is not', null)
    .execute()
  return rows.length
}

export interface CreateInboxInput {
  type: string
  category: NotificationCategory
  severity: NotificationSeverity
  title: string
  body: string
  farmId?: number | null
  farmName?: string
  href?: string
  sourceKey?: string
  /** The incident it is about, so closing that incident marks it read. */
  incidentId?: number
}

/**
 * Writes one notification into Stacks' `notifications` table, deduplicating by
 * `sourceKey` (idempotency key) so retries or repeated sweeps never create duplicates.
 * Null when nothing new was written.
 */
export async function createInboxNotification(userId: number, input: CreateInboxInput): Promise<InboxItem | null> {
  if (!Number.isSafeInteger(userId) || userId <= 0)
    return null

  const cleanSourceKey = input.sourceKey?.trim().slice(0, 200) || undefined
  if (cleanSourceKey) {
    const existing = await useDatabase().getUserNotifications(userId)
    if (existing.map(parseInboxRow).some(item => item.sourceKey === cleanSourceKey))
      return null
  }

  const row = await useDatabase().send({
    userId,
    type: input.type,
    ...(cleanSourceKey ? { idempotencyKey: `${userId}:${cleanSourceKey}`.slice(0, 250) } : {}),
    broadcast: false,
    data: {
      category: input.category,
      severity: input.severity,
      title: input.title.slice(0, 160),
      body: input.body.slice(0, 500),
      farmId: input.farmId ?? null,
      farmName: input.farmName ?? '',
      href: safeHref(input.href),
      ...(cleanSourceKey ? { sourceKey: cleanSourceKey } : {}),
      ...(input.incidentId ? { incidentId: input.incidentId } : {}),
    },
  })
  return parseInboxRow(row)
}

/**
 * Who hears about a holding: its owner, and the team members whose grant holds
 * `requiredScope` for it. A grant for some fields only covers what is about one
 * of those, so an alert about a field names it.
 */
export async function holdingNotificationRecipients(
  farmId: number,
  requiredScope: string,
  fieldId: number | null = null,
): Promise<Array<{ userId: number, email: string, isOwner: boolean }>> {
  const farm = await db.selectFrom('farms')
    .select(['id', 'user_id', 'name'])
    .where('id', '=', farmId)
    .where('deleted_at', 'is', null)
    .executeTakeFirst() as { id?: unknown, user_id?: unknown, name?: unknown } | undefined
  if (!farm?.id)
    return []

  const results = new Map<number, { userId: number, email: string, isOwner: boolean }>()

  const ownerId = Number(farm.user_id ?? 0)
  if (Number.isSafeInteger(ownerId) && ownerId > 0) {
    const owner = await db.selectFrom('users')
      .select(['id', 'email', 'disabled_at'])
      .where('id', '=', ownerId)
      .executeTakeFirst() as { id?: unknown, email?: unknown, disabled_at?: unknown } | undefined
    if (owner?.id && !owner.disabled_at) {
      results.set(ownerId, { userId: ownerId, email: String(owner.email ?? '').toLowerCase(), isOwner: true })
    }
  }

  const now = new Date()
  const grants = listTeamGrants(farmId).filter(g => !g.revokedAt && !isGrantExpired(g.expiresAt, now.getTime()) && hasFarmPermission(g, requiredScope, fieldId, now))
  if (grants.length > 0) {
    const emails = [...new Set(grants.map(g => g.email.trim().toLowerCase()).filter(Boolean))]
    if (emails.length > 0) {
      const users = await Promise.resolve(
        db.selectFrom('users')
          .select(['id', 'email', 'email_verified_at', 'disabled_at'])
          .where('disabled_at', 'is', null)
          .execute() as Promise<Array<{ id: unknown, email: unknown, email_verified_at: unknown, disabled_at: unknown }>>,
      ).catch(() => [])
      const emailSet = new Set(emails)
      for (const u of users) {
        const email = String(u.email ?? '').trim().toLowerCase()
        const uid = Number(u.id)
        if (!emailSet.has(email) || !u.email_verified_at || !Number.isSafeInteger(uid) || uid <= 0)
          continue
        if (!results.has(uid))
          results.set(uid, { userId: uid, email, isOwner: false })
      }
    }
  }

  return [...results.values()]
}

export function categoryForAlertFacts(facts: AlertFacts): NotificationCategory {
  switch (facts.kind) {
    case 'finding':
      return 'findings'
    case 'incident':
    case 'duress':
    case 'halt':
    case 'lone_worker':
    case 'sensors_offline':
      return 'security'
    case 'move_aborted':
    case 'move_overdue':
    case 'animals_missing':
      return 'herding'
    case 'frost':
      return 'weather'
    case 'upkeep':
      return 'operations'
  }
}

export function severityForAlertFacts(facts: AlertFacts): NotificationSeverity {
  switch (facts.kind) {
    case 'duress':
    case 'halt':
    case 'lone_worker':
      return 'critical'
    case 'incident':
      return facts.severity === 'critical' ? 'critical' : facts.severity === 'high' ? 'high' : 'medium'
    case 'finding':
      return facts.severity === 'high' ? 'high' : facts.severity === 'medium' ? 'medium' : 'info'
    case 'move_overdue':
    case 'animals_missing':
    case 'frost':
      return 'high'
    case 'move_aborted':
    case 'sensors_offline':
    case 'upkeep':
      return 'medium'
  }
}

export function alertNotificationHref(farmId: number, facts: AlertFacts): string {
  switch (facts.kind) {
    case 'finding':
      return `/dashboard/detections?farm=${farmId}#detection-${facts.findingId}-name`
    case 'move_aborted':
    case 'move_overdue':
      return `/dashboard/herding?farm=${farmId}`
    case 'animals_missing':
      return `/dashboard/fields?farm=${farmId}`
    case 'frost':
      return `/dashboard/weather?farm=${farmId}`
    case 'upkeep':
      return facts.items.every(item => item.code.startsWith('drone_'))
        ? `/dashboard/drone?farm=${farmId}`
        : `/dashboard?farm=${farmId}`
    default:
      return `/dashboard/security?farm=${farmId}`
  }
}

/** Human-readable localized title + short body for in-app inbox and push notifications. */
export function summarizeAlertFacts(facts: AlertFacts, farmName: string, locale: SiteLocale = 'en'): { title: string, body: string } {
  const copy = translationsFor(locale)
  const fill = (tpl: string, vals: Record<string, string | number>) => fillPlaceholders(tpl, vals, locale)
  switch (facts.kind) {
    case 'finding': {
      const sevLabel = copy.enums.detectionSeverity[facts.severity as keyof typeof copy.enums.detectionSeverity] ?? facts.severity
      const kindLabel = copy.enums.detectionKind[facts.findingKind as keyof typeof copy.enums.detectionKind] ?? facts.findingKind
      return {
        title: fill(copy.notificationsCenter.pushFindingTitle, { severity: sevLabel, label: facts.label }),
        body: fill(copy.notificationsCenter.pushFindingBody, { kind: kindLabel, field: facts.field, farm: farmName }),
      }
    }
    case 'incident': {
      const threat = copy.enums.threatKind[facts.threatKind as keyof typeof copy.enums.threatKind] ?? facts.threatKind
      const sev = copy.enums.incidentSeverity[facts.severity as keyof typeof copy.enums.incidentSeverity] ?? facts.severity
      return {
        title: `${threat} (${sev})`,
        body: `${farmName} · ${facts.zone || `#${facts.incidentId}`}`,
      }
    }
    case 'halt':
      return {
        title: copy.securityAlertEmail.titleHalt,
        body: fill(copy.securityAlertEmail.bodyHalt, { moves: facts.stoppedMoves, flights: facts.cancelledFlights }),
      }
    case 'lone_worker':
      return {
        title: copy.securityAlertEmail.titleLoneWorker,
        body: `${farmName} · ${facts.worker} (${facts.place})`,
      }
    case 'move_aborted':
      return {
        title: copy.securityAlertEmail.titleMoveAborted,
        body: `${farmName} · #${facts.moveId}`,
      }
    case 'move_overdue':
      return {
        title: copy.securityAlertEmail.titleMoveOverdue,
        body: `${farmName} · #${facts.moveId}`,
      }
    case 'sensors_offline':
      return {
        title: copy.securityAlertEmail.titleSensorsOffline,
        body: `${farmName} · ${facts.sensors.join(', ')}`,
      }
    case 'animals_missing':
      return {
        title: copy.securityAlertEmail.titleAnimalsMissing,
        body: `${farmName} · ${facts.herd} (${facts.counted}/${facts.expected})`,
      }
    case 'frost': {
      const title = facts.fields.some(f => f.lowestC <= 0) ? copy.frostEmail.titleFrost : copy.frostEmail.titleNear
      const fieldNames = facts.fields.slice(0, 3).map(f => f.name).join(', ')
      return { title, body: `${farmName} · ${fieldNames}` }
    }
    case 'upkeep':
      return {
        title: copy.upkeepEmail.title,
        body: `${farmName} · ${countText(facts.items.length, copy.notificationsCenter.upkeepItemsOne, copy.notificationsCenter.upkeepItemsOther)}`,
      }
    case 'duress':
      return { title: copy.securityAlertEmail.titleDuress, body: copy.securityAlertEmail.bodyDuress }
  }
}

/** Who an alert is for besides the owner: a scope the team member needs, on the field it is about. */
type AlertAudience = { ownerOnly: true, requiredScope?: undefined, fieldId?: undefined } | { ownerOnly?: undefined, requiredScope: string, fieldId?: number | null }

/**
 * Writes an alert into every eligible recipient's durable in-app inbox AND
 * queues a push notification in the persistent outbox (respecting preferences
 * and quiet hours unless `bypassQuietHours`). Concealed duress alarms are
 * skipped here on purpose so they never show up on the owner's device.
 */
export async function fanOutInboxAndPushForHolding(params: {
  farmId: number
  event: string
  eventKey: string
  sameAs?: string
  facts: AlertFacts
  bypassQuietHours: boolean
  concealed?: boolean
  now?: Date
} & AlertAudience): Promise<{ inboxWritten: number, pushQueued: number }> {
  if (params.concealed || params.facts.kind === 'duress')
    return { inboxWritten: 0, pushQueued: 0 }

  const now = params.now ?? new Date()
  const farmRow = await db.selectFrom('farms')
    .select(['id', 'name'])
    .where('id', '=', params.farmId)
    .where('deleted_at', 'is', null)
    .executeTakeFirst() as { id?: unknown, name?: unknown } | undefined
  const farmName = String(farmRow?.name ?? `#${params.farmId}`)

  const category = categoryForAlertFacts(params.facts)
  const severity = severityForAlertFacts(params.facts)
  const href = alertNotificationHref(params.farmId, params.facts)
  const bypassPrefs = severity === 'critical' || params.bypassQuietHours
  const rule = getAlertRoutingRule(params.farmId)
  const everyone = await holdingNotificationRecipients(params.farmId, params.requiredScope ?? '', params.fieldId)
  const recipients = params.ownerOnly ? everyone.filter(recipient => recipient.isOwner) : everyone

  let inboxWritten = 0
  let pushQueued = 0
  const readers: Record<number, { title: string, body: string }> = {}

  for (const recipient of recipients) {
    const prefs = await getUserNotificationPreferences(recipient.userId)
    const allowInApp = bypassPrefs || prefs[category].in_app
    const allowPush = bypassPrefs || prefs[category].push
    // The language saved for alerts is the owner's choice for the holding's own mail; a team
    // member reads theirs in the language of their account.
    const account = await savedAccountLocale(recipient.userId)
    const locale = (recipient.isOwner ? rule.locale ?? account : account ?? rule.locale) ?? 'en'
    const { title, body } = summarizeAlertFacts(params.facts, farmName, locale)

    if (allowInApp) {
      const created = await createInboxNotification(recipient.userId, {
        type: params.event,
        category,
        severity,
        title,
        body,
        farmId: params.farmId,
        farmName,
        href,
        sourceKey: `${params.farmId}:${params.sameAs ?? params.eventKey}`,
        ...(params.facts.kind === 'incident' ? { incidentId: params.facts.incidentId } : {}),
      })
      if (created) {
        inboxWritten++
        readers[recipient.userId] = { title, body }
      }
    }

    if (allowPush && countPushDevices(recipient.userId) > 0) {
      const snoozeIso = bypassPrefs ? null : getNotificationSnoozeUntil(recipient.userId, now)
      const quietUntil = params.bypassQuietHours ? null : quietHoursEnd(rule, now)
      const snoozeDate = snoozeIso ? new Date(snoozeIso) : null
      const notBefore = quietUntil && snoozeDate
        ? (quietUntil.getTime() >= snoozeDate.getTime() ? quietUntil : snoozeDate)
        : (snoozeDate ?? quietUntil)
      const queued = enqueueDelivery({
        farmId: params.farmId,
        id: `${params.sameAs ?? params.eventKey}:push:user:${recipient.userId}`,
        channel: 'push',
        target: String(recipient.userId),
        event: params.event,
        payload: {
          title,
          body,
          url: href,
          tag: `${params.event}:${params.farmId}`,
          severity,
          category,
          farmId: params.farmId,
        },
      }, { now, notBefore })
      if (queued)
        pushQueued++
    }
  }

  // A toast for everyone it is news to, each in their own language. Raised again, it wrote nothing and shows nothing.
  if (inboxWritten > 0) {
    try {
      publishHoldingEvent(params.farmId, 'notification.created', { event: params.event, category, severity, href, farmId: params.farmId, farmName, readers })
    }
    catch {
      // Live stream is best-effort.
    }
  }

  return { inboxWritten, pushQueued }
}

/**
 * Live attention summary across all holdings this user can access (including
 * admins inspecting all holdings): surfaces open high-severity findings and
 * open security incidents with direct deep links.
 */
export async function liveAttentionForUser(
  userId: number,
  email: string,
  emailVerified: boolean,
): Promise<{
  holdings: HoldingAttentionItem[]
  totalOpenFindings: number
  totalHighFindings: number
  totalOpenIncidents: number
}> {
  const holdings = await accessibleFarmsFor(userId, email, emailVerified)
  if (holdings.length === 0)
    return { holdings: [], totalOpenFindings: 0, totalHighFindings: 0, totalOpenIncidents: 0 }

  const attention: HoldingAttentionItem[] = []
  let totalOpenFindings = 0
  let totalHighFindings = 0
  let totalOpenIncidents = 0

  for (const h of holdings) {
    const detectionScope = scopedFieldIds(h, 'detections:read')
    const canSeeDetections = detectionScope?.length !== 0
    const canSeeSecurity = hasHoldingScopePermission(h, 'security:read')

    const [det, openIncRows] = await Promise.all([
      canSeeDetections ? detectionTotals(h.id, detectionScope) : Promise.resolve({ open: 0, highOpen: 0 }),
      canSeeSecurity
        ? Promise.resolve(
            db.selectFrom('security_incidents')
              .select(['id'])
              .where('farm_id', '=', h.id)
              // A silent coercion alarm shows nowhere on site, a count included.
              .where('threat_kind', '!=', DURESS_THREAT)
              .where('purged_at', 'is', null)
              .where('status', 'in', ['open', 'verifying', 'escalated'])
              .execute() as Promise<Array<{ id: unknown }>>,
          ).catch(() => [])
        : Promise.resolve([]),
    ])

    const openIncidents = openIncRows.length
    totalOpenFindings += det.open
    totalHighFindings += det.highOpen
    totalOpenIncidents += openIncidents

    if (det.open > 0 || openIncidents > 0) {
      attention.push({
        farmId: h.id,
        farmName: h.name,
        openFindings: det.open,
        highFindings: det.highOpen,
        openIncidents,
        detectionsHref: `/dashboard/detections?farm=${h.id}`,
        highDetectionsHref: `/dashboard/detections?farm=${h.id}&severity=high`,
        securityHref: `/dashboard/security?farm=${h.id}`,
      })
    }
  }

  attention.sort((a, b) => b.highFindings - a.highFindings || b.openIncidents - a.openIncidents || b.openFindings - a.openFindings)
  return { holdings: attention, totalOpenFindings, totalHighFindings, totalOpenIncidents }
}
