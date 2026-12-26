import type { APNSConfig, CraftActivityState } from '@stacksjs/push'
import type { AccessibleHolding } from '../dashboard'
import type { LoneWorkerSession } from '../security/lone-worker-safety'
import type { SiteLocale } from '../translations'
import { randomUUID } from 'node:crypto'
import { db } from '@stacksjs/database'
import { log } from '@stacksjs/logging'
import { recordNotificationDelivery } from '@stacksjs/notifications'
import { craftActivityState, isUnregisteredApplePush, sendLiveActivity } from '@stacksjs/push'
import { savedAccountLocale } from '../account-preferences'
import { accessibleFarmsFor, hasHoldingScopePermission } from '../dashboard'
import { publishHoldingEvent } from '../realtime/stream-hub'
import { isLoneWorker, listLoneWorkerSessions } from '../security/lone-worker-safety'
import { opsKvDeleteKeys, opsKvGet, opsKvList, opsKvSet } from '../sqlite-kv'
import { countText, fillPlaceholders, formatFigure, translationsFor } from '../translations'

/**
 * Native iOS / Craft Live Activities (`@stacksjs/push` `sendLiveActivity` +
 * `craftActivityState`) synchronized with Open Farming's real-time Web Live
 * Activity Dock over holding SSE (`live_activity.updated`).
 *
 * Covers the three time-bounded field operations farmers monitor on the move:
 * - `lone_worker`: SVLFG dead-man shift countdown timer & overdue escalation
 * - `herd_move`: multi-step aerial herding drive progress
 * - `flight`: drone scouting sortie progress & high-severity findings alert
 */

export type LiveActivityKind = 'lone_worker' | 'herd_move' | 'flight'

export interface RegisteredLiveActivityToken {
  id: string
  userId: number
  farmId: number
  kind: LiveActivityKind
  entityId: string
  apnsToken: string
  deviceLabel: string
  createdAt: string
  lastPushedAt: string | null
}

/** A live activity as one reader sees it. */
export interface LiveActivitySnapshot extends ActivityText {
  id: string
  farmId: number
  farmName: string
  kind: LiveActivityKind
  entityId: string
  href: string
  updatedAt: string
  /** This reader's phone shows it too. */
  hasAppleToken: boolean
  isDemo: boolean
}

interface StoredLiveActivity {
  farmId: number
  farmName: string
  entityId: string
  subject: LiveActivitySubject
  event: 'update' | 'end'
  updatedAt: string
  /** The worker a `lone_worker` activity is about, who may follow it without reading security. */
  workerId?: string
  exampleFor?: number
}

export interface LiveActivityPushResult {
  attempted: number
  delivered: number
  pruned: number
  skippedUnconfigured: boolean
}

const NS_LIVE_TOKENS = 'notifications:live_activity_tokens'
const NS_LIVE_STATES = 'notifications:live_activity_states'
const ACTIVE_STATE_TTL_SECONDS = 8 * 3600
const ENDED_STATE_TTL_SECONDS = 120
/** A phone marks an activity as stale when nothing was heard for this long. */
const STALE_AFTER_MS = 30 * 60_000
const TOKEN_TTL_SECONDS = 12 * 3600
const MAX_LIVE_TOKENS_PER_USER = 12

const tokenKey = (userId: number, kind: LiveActivityKind, entityId: string) => `${userId}:${kind}:${entityId}`
const stateKey = (farmId: number, kind: LiveActivityKind, entityId: string) => `${farmId}:${kind}:${entityId}`

function isValidHexPushToken(token: string): boolean {
  return /^[0-9a-f]{32,512}$/i.test(token.trim())
}

function cleanEntityId(raw: unknown): string {
  return String(raw ?? '').trim().replace(/[^a-zA-Z0-9._:-]/g, '').slice(0, 80)
}

/** Registers a rotating Craft iOS ActivityKit push token for a live field operation. */
export function registerLiveActivityToken(params: {
  userId: number
  farmId: number
  kind: LiveActivityKind
  entityId: string
  pushToken: string
  deviceLabel?: string
  now?: Date
}): { ok: true, registration: Omit<RegisteredLiveActivityToken, 'apnsToken'> } | { ok: false, message: string } {
  const now = params.now ?? new Date()
  const entityId = cleanEntityId(params.entityId)
  const cleanToken = String(params.pushToken ?? '').trim()
  if (!entityId)
    return { ok: false, message: 'Provide a valid entity id for the Live Activity.' }
  if (!isValidHexPushToken(cleanToken))
    return { ok: false, message: 'Provide a valid hexadecimal Apple Live Activity push token.' }

  const key = tokenKey(params.userId, params.kind, entityId)
  const existing = opsKvGet<RegisteredLiveActivityToken>(NS_LIVE_TOKENS, key, now.getTime())
  const record: RegisteredLiveActivityToken = {
    id: existing?.id ?? `la_${randomUUID().replace(/-/g, '').slice(0, 14)}`,
    userId: params.userId,
    farmId: params.farmId,
    kind: params.kind,
    entityId,
    apnsToken: cleanToken,
    deviceLabel: String(params.deviceLabel ?? 'iPhone Live Activity').trim().slice(0, 80) || 'iPhone Live Activity',
    createdAt: existing?.createdAt ?? now.toISOString(),
    lastPushedAt: existing?.lastPushedAt ?? null,
  }
  opsKvSet(NS_LIVE_TOKENS, key, record, TOKEN_TTL_SECONDS, now.getTime())

  // Enforce per-user cap so abandoned activities never accumulate unboundedly.
  const all = opsKvList<RegisteredLiveActivityToken>(NS_LIVE_TOKENS, now.getTime(), false, `${params.userId}:`)
    .map(r => ({ key: r.key, value: r.value }))
    .sort((a, b) => b.value.createdAt.localeCompare(a.value.createdAt))
  if (all.length > MAX_LIVE_TOKENS_PER_USER)
    opsKvDeleteKeys(NS_LIVE_TOKENS, all.slice(MAX_LIVE_TOKENS_PER_USER).map(item => item.key))

  const { apnsToken: _secret, ...safe } = record
  return { ok: true, registration: safe }
}

/** Removes a registered Live Activity push token for `userId`. */
export function unregisterLiveActivityToken(userId: number, idOrKey: string): boolean {
  const target = String(idOrKey ?? '').trim()
  if (!target)
    return false
  const rows = opsKvList<RegisteredLiveActivityToken>(NS_LIVE_TOKENS, undefined, false, `${userId}:`)
  const match = rows.find(r => r.value.id === target || r.key === `${userId}:${target}`)
  if (!match)
    return false
  return opsKvDeleteKeys(NS_LIVE_TOKENS, [match.key]) > 0
}

/** Lists sanitized Live Activity token registrations for `userId`. */
export function listUserLiveActivityTokens(userId: number): Array<Omit<RegisteredLiveActivityToken, 'apnsToken'>> {
  return opsKvList<RegisteredLiveActivityToken>(NS_LIVE_TOKENS, undefined, false, `${userId}:`)
    .map(({ value }) => {
      const { apnsToken: _secret, ...safe } = value
      return safe
    })
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
}

/** GDPR Art. 17 helper: wipes every Live Activity token belonging to `userId`. */
export function eraseUserLiveActivities(userId: number): number {
  const keys = opsKvList<RegisteredLiveActivityToken>(NS_LIVE_TOKENS, undefined, false, `${userId}:`).map(r => r.key)
  return keys.length > 0 ? opsKvDeleteKeys(NS_LIVE_TOKENS, keys) : 0
}

/**
 * What is going on, as facts. The words are made where somebody reads them, in
 * their language, so nothing stored or sent to several people carries a sentence.
 */
export type LiveActivitySubject
  = | { kind: 'lone_worker', sessionId: string, taskType: string, place: string, startedAt: string, nextDueAt: string, status: 'active' | 'overdue_escalated' | 'closed' }
    | { kind: 'herd_move', moveId: number, herd: string, from: string, to: string, head: number, missing: number, status: HerdMoveActivityStatus, startedAt: string | null }
    | { kind: 'flight', flightId: number, field: string, purpose: string, status: 'scheduled' | 'in_progress' | 'complete' | 'failed', hectaresCovered?: number, highFindings?: number, totalFindings?: number, durationMinutes?: number }

type HerdMoveActivityStatus = 'authorised' | 'flying' | 'complete' | 'aborted' | 'expired' | 'rejected'

interface ActivityText { title: string, state: CraftActivityState }

const entityIdOf = (subject: LiveActivitySubject): string =>
  subject.kind === 'lone_worker' ? subject.sessionId : String(subject.kind === 'herd_move' ? subject.moveId : subject.flightId)

/** Whether nothing more will happen in it, so it leaves the dock and the lock screen. */
function hasEnded(subject: LiveActivitySubject): boolean {
  if (subject.kind === 'lone_worker')
    return subject.status === 'closed'
  if (subject.kind === 'herd_move')
    return subject.status !== 'authorised' && subject.status !== 'flying'
  return subject.status === 'complete' || subject.status === 'failed'
}

/** Whether somebody has to look now, so a phone shows it as an alert and not as a quiet update. */
function needsSomebody(subject: LiveActivitySubject): boolean {
  if (subject.kind === 'lone_worker')
    return subject.status === 'overdue_escalated'
  if (subject.kind === 'herd_move')
    return subject.status === 'aborted' || subject.missing > 0
  return false
}

function hrefOf(subject: LiveActivitySubject, farmId: number): string {
  if (subject.kind === 'lone_worker')
    return `/dashboard/security?farm=${farmId}`
  if (subject.kind === 'herd_move')
    return subject.status === 'complete' ? `/dashboard/replay?move=${subject.moveId}&farm=${farmId}` : `/dashboard/herding?farm=${farmId}`
  return subject.highFindings ? `/dashboard/detections?farm=${farmId}&severity=high` : `/dashboard/flights?farm=${farmId}`
}

/** A live activity in words, with its progress, for one reader's language. */
export function describeLiveActivity(subject: LiveActivitySubject, farm: { id: number, name: string }, locale: SiteLocale, now = new Date()): ActivityText {
  const copy = translationsFor(locale).liveActivity
  const deepLink = hrefOf(subject, farm.id)
  if (subject.kind === 'lone_worker')
    return { title: `${farm.name} · ${subject.place}`, state: loneWorkerState(subject, deepLink, locale, now) }
  if (subject.kind === 'herd_move')
    return { title: `${farm.name} · ${fillPlaceholders(copy.driveTitle, { id: String(subject.moveId) }, locale)}`, state: herdMoveState(subject, deepLink, locale, now) }
  return { title: `${farm.name} · ${subject.field}`, state: flightState(subject, deepLink, locale) }
}

function loneWorkerState(subject: Extract<LiveActivitySubject, { kind: 'lone_worker' }>, deepLink: string, locale: SiteLocale, now: Date): CraftActivityState {
  const { liveActivity: copy, enums } = translationsFor(locale)
  const nowMs = now.getTime()
  const startedMs = Date.parse(subject.startedAt) || nowMs
  const dueMs = Date.parse(subject.nextDueAt) || nowMs
  const closed = subject.status === 'closed'
  const overdue = !closed && (subject.status === 'overdue_escalated' || dueMs <= nowMs)
  const remainingSeconds = closed ? 0 : Math.max(0, Math.round((dueMs - nowMs) / 1000))
  const progress = closed || overdue ? 1 : Math.max(0.05, Math.min(0.99, (nowMs - startedMs) / Math.max(60_000, dueMs - startedMs)))
  return {
    status: closed ? copy.shiftEnded : overdue ? copy.shiftOverdue : copy.shiftActive,
    detail: `${enums.soloTask[subject.taskType as keyof typeof enums.soloTask] ?? subject.taskType} · ${subject.place}`,
    staleStatus: copy.shiftOverdue,
    durationSeconds: Math.max(0, Math.round((nowMs - startedMs) / 1000)),
    progress,
    sessionStartedAt: startedMs,
    timerStartedAt: startedMs,
    timerEndsAt: dueMs,
    remainingSeconds,
    steps: 3,
    step: closed || overdue ? 3 : 2,
    stepProgress: progress,
    trailingText: closed ? copy.ended : overdue ? copy.overdue : fillPlaceholders(copy.minutesLeft, { minutes: Math.max(1, Math.ceil(remainingSeconds / 60)) }, locale),
    detailAccent: closed ? undefined : overdue ? copy.checkInNow : copy.timerRunning,
    detailAccentTone: overdue ? 'warning' : 'positive',
    actions: [{ label: closed ? copy.openSecurity : copy.checkIn, deepLink }],
  }
}

function herdMoveState(subject: Extract<LiveActivitySubject, { kind: 'herd_move' }>, deepLink: string, locale: SiteLocale, now: Date): CraftActivityState {
  const copy = translationsFor(locale).liveActivity
  const nowMs = now.getTime()
  const startedMs = subject.startedAt ? Date.parse(subject.startedAt) : Number.NaN
  const step = subject.status === 'authorised' ? 2 : subject.status === 'flying' ? 3 : 4
  const status = {
    authorised: copy.driveAuthorised,
    flying: copy.driveFlying,
    complete: subject.missing > 0 ? countText(subject.missing, copy.driveMissingOne, copy.driveMissingOther) : copy.driveComplete,
    aborted: copy.driveAborted,
    expired: copy.driveLapsed,
    rejected: copy.driveLapsed,
  }[subject.status]
  const warning = needsSomebody(subject)
  return {
    status,
    detail: fillPlaceholders(copy.driveDetail, { herd: subject.herd, from: subject.from, to: subject.to }, locale),
    staleStatus: copy.driveStale,
    distanceMeters: 0,
    showsDistance: false,
    durationSeconds: Number.isFinite(startedMs) ? Math.max(0, Math.round((nowMs - startedMs) / 1000)) : 0,
    // By step: nobody measures how far the herd has come.
    progress: step / 4,
    ...(Number.isFinite(startedMs) ? { sessionStartedAt: startedMs } : {}),
    steps: 4,
    step,
    stepProgress: step / 4,
    trailingText: countText(subject.head, copy.headOne, copy.headOther),
    detailAccent: warning ? copy.checkOnTheSpot : undefined,
    detailAccentTone: warning ? 'warning' : 'positive',
    actions: [{ label: subject.status === 'complete' ? copy.replayDrive : copy.openHerding, deepLink }],
  }
}

function flightState(subject: Extract<LiveActivitySubject, { kind: 'flight' }>, deepLink: string, locale: SiteLocale): CraftActivityState {
  const { liveActivity: copy, features } = translationsFor(locale)
  const step = subject.status === 'scheduled' ? 1 : subject.status === 'in_progress' ? 2 : 3
  const high = subject.highFindings ?? 0
  const total = subject.totalFindings ?? 0
  const failed = subject.status === 'failed'
  const purpose = (features as Record<string, { name?: string } | undefined>)[subject.purpose]?.name
  return {
    status: subject.status === 'scheduled' ? copy.flightScheduled : subject.status === 'in_progress' ? copy.flightActive : failed ? copy.flightFailed : copy.flightComplete,
    detail: purpose ?? subject.field,
    staleStatus: copy.flightStale,
    durationSeconds: Math.max(0, Math.round((subject.durationMinutes ?? 0) * 60)),
    progress: step / 3,
    steps: 3,
    step,
    stepProgress: step / 3,
    trailingText: subject.hectaresCovered ? `${formatFigure(subject.hectaresCovered, locale)} ha` : total > 0 ? countText(total, copy.findingsOne, copy.findingsOther) : '',
    detailAccent: high > 0 ? countText(high, copy.seriousOne, copy.seriousOther) : failed ? copy.lookAtDrone : undefined,
    detailAccentTone: high > 0 || failed ? 'warning' : 'positive',
    actions: [{ label: high > 0 ? copy.openFindings : copy.openFlights, deepLink }],
  }
}

/** Who may follow an activity: by role, and a lone worker always their own shift. */
export function mayFollowLiveActivity(
  holding: AccessibleHolding | undefined,
  email: string,
  kind: LiveActivityKind,
  workerId?: string,
): boolean {
  if (!holding)
    return false
  if (kind === 'herd_move')
    return hasHoldingScopePermission(holding, 'herding:read')
  if (kind === 'flight')
    return hasHoldingScopePermission(holding, 'flights:read')
  return hasHoldingScopePermission(holding, 'security:read')
    || Boolean(workerId && isLoneWorker({ workerId }, email) && hasHoldingScopePermission(holding, 'lone_worker:self'))
}

/** The phones that follow an activity and still may, by the language of their account. Others are forgotten. */
async function followers(farmId: number, kind: LiveActivityKind, entityId: string, workerId: string | undefined, viewerUserId: number | undefined, nowMs: number): Promise<Array<{ key: string, value: RegisteredLiveActivityToken, locale: SiteLocale }>> {
  const tokens = opsKvList<RegisteredLiveActivityToken>(NS_LIVE_TOKENS, nowMs)
    .filter(({ value }) => value.farmId === farmId && value.kind === kind && value.entityId === entityId)
    .filter(({ value }) => viewerUserId === undefined || value.userId === viewerUserId)
  const out: Array<{ key: string, value: RegisteredLiveActivityToken, locale: SiteLocale }> = []
  for (const { key, value } of tokens) {
    const user = await db.selectFrom('users').select(['email', 'email_verified_at']).where('id', '=', value.userId).where('disabled_at', 'is', null).executeTakeFirst() as { email?: string, email_verified_at?: unknown } | undefined
    const email = String(user?.email ?? '')
    const holding = user ? (await accessibleFarmsFor(value.userId, email, Boolean(user.email_verified_at))).find(item => item.id === farmId) : undefined
    if (mayFollowLiveActivity(holding, email, kind, workerId))
      out.push({ key, value, locale: await savedAccountLocale(value.userId) ?? 'en' })
    else
      opsKvDeleteKeys(NS_LIVE_TOKENS, [key])
  }
  return out
}

/**
 * Show how an activity stands now: on the consoles of everybody who may see
 * it, and on the phones that follow it.
 */
export async function publishLiveActivity(params: {
  farmId: number
  subject: LiveActivitySubject
  workerId?: string
  /** An example started by this person, which nobody else sees. */
  exampleFor?: number
  now?: Date
  apnsCredentials?: APNSConfig
  liveActivitySender?: typeof sendLiveActivity
}): Promise<{ id: string, push: LiveActivityPushResult }> {
  const { farmId, subject, workerId, exampleFor } = params
  const now = params.now ?? new Date()
  const entityId = exampleFor ? `example-${exampleFor}` : cleanEntityId(entityIdOf(subject))
  const event = hasEnded(subject) ? 'end' as const : 'update' as const
  const farmRow = await db.selectFrom('farms').select(['name']).where('id', '=', farmId).executeTakeFirst() as { name?: unknown } | undefined
  const stored: StoredLiveActivity = {
    farmId,
    farmName: String(farmRow?.name ?? `#${farmId}`),
    entityId,
    subject,
    event,
    updatedAt: now.toISOString(),
    ...(workerId ? { workerId } : {}),
    ...(exampleFor ? { exampleFor } : {}),
  }
  opsKvSet(NS_LIVE_STATES, stateKey(farmId, subject.kind, entityId), stored, event === 'end' ? ENDED_STATE_TTL_SECONDS : ACTIVE_STATE_TTL_SECONDS, now.getTime())

  const id = `${farmId}:${subject.kind}:${entityId}`
  const text = (locale: SiteLocale) => textOf(stored, locale, now)
  try {
    publishHoldingEvent(farmId, 'live_activity.updated', {
      id,
      farmId,
      farmName: stored.farmName,
      kind: subject.kind,
      entityId,
      href: hrefOf(subject, farmId),
      event,
      updatedAt: stored.updatedAt,
      ...(workerId ? { workerId } : {}),
      ...(exampleFor ? { userId: exampleFor } : {}),
      texts: { en: text('en'), de: text('de'), nl: text('nl') },
    })
  }
  catch {
    // Live SSE broadcast is best-effort.
  }

  const push: LiveActivityPushResult = { attempted: 0, delivered: 0, pruned: 0, skippedUnconfigured: false }
  const following = await followers(farmId, subject.kind, entityId, workerId, exampleFor, now.getTime())
  for (const [locale, group] of Map.groupBy(following, follower => follower.locale)) {
    if (!await pushTo(group, text(locale), { ...params, event, entityId, now, push }))
      break
  }
  return { id, push }
}

/** Push one text to the phones of its language. False when pushing is not set up here, so no more is tried. */
async function pushTo(
  group: Array<{ key: string, value: RegisteredLiveActivityToken }>,
  { title, state }: ActivityText,
  options: { farmId: number, subject: LiveActivitySubject, event: 'update' | 'end', entityId: string, now: Date, push: LiveActivityPushResult, apnsCredentials?: APNSConfig, liveActivitySender?: typeof sendLiveActivity },
): Promise<boolean> {
  const { event, now, push, subject } = options
  push.attempted += group.length
  try {
    const res = await (options.liveActivitySender ?? sendLiveActivity)(group.map(item => item.value.apnsToken), {
      event,
      contentState: craftActivityState(state),
      timestamp: now,
      ...(event === 'end' ? { dismissalDate: new Date(now.getTime() + 5 * 60_000) } : { staleDate: new Date(now.getTime() + STALE_AFTER_MS) }),
      ...(needsSomebody(subject) ? { alert: { title: state.status, body: state.detail ?? title } } : {}),
      priority: 'high',
      relevanceScore: state.detailAccentTone === 'warning' ? 100 : 75,
    }, options.apnsCredentials)

    if (!res.success && /APNs requires|not configured|missing/i.test(String(res.message ?? ''))) {
      push.skippedUnconfigured = true
      return false
    }

    const perToken = Array.isArray(res.data?.results) ? res.data.results : []
    for (const [i, entry] of group.entries()) {
      const outcome = perToken[i]
      const accepted = Boolean(outcome?.success || (perToken.length === 0 && res.success))
      const gone = !accepted && outcome && isUnregisteredApplePush(outcome)
      if (!accepted && !gone)
        continue
      if (gone)
        push.pruned++
      else
        push.delivered++
      if (gone || event === 'end')
        opsKvDeleteKeys(NS_LIVE_TOKENS, [entry.key])
      else
        opsKvSet(NS_LIVE_TOKENS, entry.key, { ...entry.value, lastPushedAt: now.toISOString() }, TOKEN_TTL_SECONDS, now.getTime())
      await recordNotificationDelivery({
        userId: entry.value.userId,
        channel: 'push',
        recipient: `apns-live:${entry.value.id}`,
        subject: title.slice(0, 120),
        body: state.status,
        status: gone ? 'failed' : 'sent',
        sentAt: now.toISOString(),
        ...(gone ? { error: outcome.reason || `HTTP ${outcome.status}` } : {}),
        metadata: { transport: 'live_activity', kind: subject.kind, entityId: options.entityId, event, farmId: options.farmId, ...(gone ? { pruned: true } : {}) },
      }).catch(() => {})
    }
  }
  catch (error) {
    log.warn(`[live-activity] APNs push failed for ${options.farmId}:${subject.kind}:${options.entityId}: ${error instanceof Error ? error.message : String(error)}`)
  }
  return true
}

function textOf(stored: Pick<StoredLiveActivity, 'subject' | 'farmId' | 'farmName' | 'exampleFor'>, locale: SiteLocale, now: Date): ActivityText {
  const { title, state } = describeLiveActivity(stored.subject, { id: stored.farmId, name: stored.farmName }, locale, now)
  return { title: stored.exampleFor ? `${translationsFor(locale).liveActivity.example}: ${title}` : title, state }
}

type LoneWorkerShift = Pick<LoneWorkerSession, 'id' | 'workerId' | 'taskType' | 'locationLabel' | 'startedAt' | 'nextDueAt' | 'status'>

const shiftSubject = (shift: LoneWorkerShift): LiveActivitySubject => ({
  kind: 'lone_worker',
  sessionId: shift.id,
  taskType: shift.taskType,
  place: shift.locationLabel,
  startedAt: shift.startedAt,
  nextDueAt: shift.nextDueAt,
  status: shift.status,
})

/** Show how a lone worker's shift stands. */
export async function publishLoneWorkerShift(farmId: number, shift: LoneWorkerShift): Promise<void> {
  await publishLiveActivity({ farmId, subject: shiftSubject(shift), workerId: shift.workerId })
}

interface HerdMoveRow { id: unknown, status: unknown, started_at: unknown, head_before: unknown, head_after: unknown, head_stragglers: unknown, herd: unknown, from_field: unknown, to_field: unknown, updated_at: unknown }

function herdMoveRows(farmId: number) {
  return db.selectFrom('herd_moves')
    .leftJoin('herds', 'herds.id', '=', 'herd_moves.herd_id')
    .leftJoin('fields as origin', 'origin.id', '=', 'herd_moves.from_field_id')
    .leftJoin('fields as target', 'target.id', '=', 'herd_moves.to_field_id')
    .select(['herd_moves.id as id', 'herd_moves.status as status', 'herd_moves.started_at as started_at', 'herd_moves.updated_at as updated_at', 'herd_moves.head_before as head_before', 'herd_moves.head_after as head_after', 'herd_moves.head_stragglers as head_stragglers', 'herds.name as herd', 'origin.name as from_field', 'target.name as to_field'] as never)
    .where('herd_moves.farm_id' as never, '=', farmId)
}

function moveSubject(row: HerdMoveRow): LiveActivitySubject {
  return {
    kind: 'herd_move',
    moveId: Number(row.id),
    herd: String(row.herd ?? ''),
    from: String(row.from_field ?? ''),
    to: String(row.to_field ?? ''),
    head: Number(row.head_after ?? row.head_before ?? 0),
    missing: Number(row.head_stragglers ?? 0),
    status: String(row.status) as HerdMoveActivityStatus,
    startedAt: row.started_at ? String(row.started_at) : null,
  }
}

/** Show how a herd move stands, read from its row. A plan nobody has authorised is not going on yet. */
export async function publishHerdMove(farmId: number, moveId: number): Promise<void> {
  const row = await herdMoveRows(farmId).where('herd_moves.id' as never, '=', moveId).executeTakeFirst() as HerdMoveRow | undefined
  if (row && String(row.status) !== 'planned')
    await publishLiveActivity({ farmId, subject: moveSubject(row) })
}

/**
 * Show how a drone flight stands. A drone reports several times a minute, so
 * the same news is told again only before it would count as stale.
 */
export async function publishFlight(
  farmId: number,
  flightId: number,
  status: 'in_progress' | 'complete' | 'failed',
  figures: Pick<Extract<LiveActivitySubject, { kind: 'flight' }>, 'hectaresCovered' | 'highFindings' | 'totalFindings' | 'durationMinutes'> = {},
  now = new Date(),
): Promise<void> {
  const shown = opsKvGet<StoredLiveActivity>(NS_LIVE_STATES, stateKey(farmId, 'flight', String(flightId)), now.getTime())
  if (status === 'in_progress' && shown?.event === 'update' && now.getTime() - Date.parse(shown.updatedAt) < STALE_AFTER_MS / 2)
    return
  const row = await db.selectFrom('missions').leftJoin('fields', 'fields.id', '=', 'missions.field_id')
    .select(['missions.purpose as purpose', 'fields.name as field'] as never)
    .where('missions.id' as never, '=', flightId).where('missions.farm_id' as never, '=', farmId)
    .executeTakeFirst() as { purpose?: unknown, field?: unknown } | undefined
  if (row)
    await publishLiveActivity({ farmId, subject: { kind: 'flight', flightId, field: String(row.field ?? ''), purpose: String(row.purpose ?? ''), status, ...figures }, now })
}

/**
 * What is going on across the holdings somebody can reach, in their language.
 * Shifts and herd moves are read from their own records, so an entry never
 * outlives what it is about.
 */
export async function listActiveLiveActivitiesForUser(
  userId: number,
  email: string,
  emailVerified: boolean,
  locale: SiteLocale,
  now = new Date(),
): Promise<LiveActivitySnapshot[]> {
  const holdings = await accessibleFarmsFor(userId, email, emailVerified)
  const followed = new Set(opsKvList<RegisteredLiveActivityToken>(NS_LIVE_TOKENS, now.getTime(), false, `${userId}:`).map(({ value }) => `${value.farmId}:${value.kind}:${value.entityId}`))
  const found: LiveActivitySnapshot[] = []
  for (const holding of holdings) {
    const farm = { farmId: holding.id, farmName: holding.name }
    const add = (activity: StoredLiveActivity) => {
      const id = `${holding.id}:${activity.subject.kind}:${activity.entityId}`
      found.push({ ...farm, id, kind: activity.subject.kind, entityId: activity.entityId, href: hrefOf(activity.subject, holding.id), updatedAt: activity.updatedAt, hasAppleToken: followed.has(id), isDemo: Boolean(activity.exampleFor), ...textOf(activity, locale, now) })
    }
    for (const shift of listLoneWorkerSessions(holding.id)) {
      if (shift.status !== 'closed' && mayFollowLiveActivity(holding, email, 'lone_worker', shift.workerId))
        add({ ...farm, entityId: shift.id, subject: shiftSubject(shift), event: 'update', updatedAt: shift.lastCheckInAt || shift.startedAt })
    }
    if (mayFollowLiveActivity(holding, email, 'herd_move')) {
      const moves = await herdMoveRows(holding.id).where('herd_moves.status' as never, 'in', ['flying', 'authorised']).orderBy('herd_moves.id' as never, 'desc').limit(3).execute() as HerdMoveRow[]
      for (const move of moves)
        add({ ...farm, entityId: String(move.id), subject: moveSubject(move), event: 'update', updatedAt: String(move.started_at ?? move.updated_at ?? now.toISOString()) })
    }
    if (mayFollowLiveActivity(holding, email, 'flight')) {
      for (const { value } of opsKvList<StoredLiveActivity>(NS_LIVE_STATES, now.getTime(), false, `${holding.id}:flight:`)) {
        // Written by a release from before this kept facts, it runs out within hours.
        if (value.subject && value.event !== 'end' && (!value.exampleFor || value.exampleFor === userId))
          add(value)
      }
    }
  }
  return found
    .sort((a, b) => Number(b.state.detailAccentTone === 'warning') - Number(a.state.detailAccentTone === 'warning') || b.updatedAt.localeCompare(a.updatedAt))
    .slice(0, 6)
}
