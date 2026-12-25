import type { APNSConfig, CraftActivityState } from '@stacksjs/push'
import { randomUUID } from 'node:crypto'
import { db } from '@stacksjs/database'
import { log } from '@stacksjs/logging'
import { recordNotificationDelivery } from '@stacksjs/notifications'
import { craftActivityState, isUnregisteredApplePush, sendLiveActivity } from '@stacksjs/push'
import { accessibleFarmsFor, hasHoldingScopePermission } from '../dashboard'
import { publishHoldingEvent } from '../realtime/stream-hub'
import { isLoneWorker, listLoneWorkerSessions } from '../security/lone-worker-safety'
import { opsKvDeleteKeys, opsKvGet, opsKvList, opsKvSet } from '../sqlite-kv'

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

export interface LiveActivitySnapshot {
  id: string
  farmId: number
  farmName: string
  kind: LiveActivityKind
  entityId: string
  title: string
  href: string
  event: 'update' | 'end'
  state: CraftActivityState
  craftPayload: Record<string, unknown>
  updatedAt: string
  staleAt: string | null
  hasAppleToken: boolean
  /** Optional worker identifier for `lone_worker` activities so non-security colleagues never see another worker's location. */
  workerId?: string
  isDemo?: boolean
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

/** Builds a complete Craft Live Activity state for a lone-worker safety shift. */
export function buildLoneWorkerActivityState(params: {
  farmId: number
  sessionId: string
  taskLabel: string
  locationLabel: string
  startedAt: string
  nextDueAt: string
  status: 'active' | 'overdue_escalated' | 'closed'
  now?: Date
}): CraftActivityState {
  const nowMs = (params.now ?? new Date()).getTime()
  const startedMs = Date.parse(params.startedAt) || nowMs
  const dueMs = Date.parse(params.nextDueAt) || (nowMs + 1800_000)
  const remainingSeconds = params.status === 'closed' ? 0 : Math.max(0, Math.round((dueMs - nowMs) / 1000))
  const overdue = params.status === 'overdue_escalated' || (params.status === 'active' && dueMs <= nowMs)
  const durationSeconds = Math.max(0, Math.round((nowMs - startedMs) / 1000))
  const windowMs = Math.max(60_000, dueMs - startedMs)
  const progress = params.status === 'closed' ? 1 : Math.max(0.05, Math.min(0.99, (nowMs - startedMs) / windowMs))

  return {
    status: params.status === 'closed'
      ? 'Shift ended safely'
      : overdue
        ? 'Check-in overdue'
        : 'Lone worker shift active',
    detail: `${params.taskLabel} · ${params.locationLabel}`,
    staleStatus: 'Check-in overdue',
    durationSeconds,
    progress,
    sessionStartedAt: startedMs,
    timerStartedAt: startedMs,
    timerEndsAt: dueMs,
    remainingSeconds,
    steps: 3,
    step: params.status === 'closed' ? 3 : overdue ? 3 : 2,
    stepProgress: overdue ? 1 : progress,
    trailingText: params.status === 'closed'
      ? 'Closed'
      : overdue
        ? 'Overdue'
        : `${Math.max(1, Math.ceil(remainingSeconds / 60))}m left`,
    detailAccent: overdue ? 'Check in now' : 'Safety timer live',
    detailAccentTone: overdue ? 'warning' : 'positive',
    actions: params.status === 'closed'
      ? [{ label: 'Open security', deepLink: `/dashboard/security?farm=${params.farmId}` }]
      : [{ label: 'Check in', deepLink: `/dashboard/security?farm=${params.farmId}` }],
  }
}

/** Builds a complete Craft Live Activity state for a multi-step herding drive. */
export function buildHerdMoveActivityState(params: {
  farmId: number
  moveId: number
  herdName: string
  fromField: string
  toField: string
  headCount: number
  status: 'planned' | 'authorised' | 'flying' | 'complete' | 'aborted'
  startedAt?: string | null
  distanceMeters?: number
  now?: Date
}): CraftActivityState {
  const nowMs = (params.now ?? new Date()).getTime()
  const startedMs = params.startedAt ? Date.parse(params.startedAt) : nowMs
  const stepMap = { planned: 1, authorised: 2, flying: 3, complete: 4, aborted: 4 } as const
  const progressMap = { planned: 0.25, authorised: 0.5, flying: 0.78, complete: 1, aborted: 1 } as const
  const labelMap = {
    planned: 'Drive planned',
    authorised: 'Drive authorised',
    flying: 'Herding drive active',
    complete: 'Herd arrived safely',
    aborted: 'Drive aborted - check mob',
  } as const
  const isWarning = params.status === 'aborted'

  return {
    status: labelMap[params.status],
    detail: `${params.herdName}: ${params.fromField} to ${params.toField}`,
    staleStatus: 'Check drive telemetry',
    distanceMeters: Math.max(0, Math.round(params.distanceMeters ?? 0)),
    durationSeconds: params.startedAt && Number.isFinite(startedMs) ? Math.max(0, Math.round((nowMs - startedMs) / 1000)) : 0,
    progress: progressMap[params.status],
    showsDistance: Boolean(params.distanceMeters && params.distanceMeters > 0),
    ...(params.startedAt && Number.isFinite(startedMs) ? { sessionStartedAt: startedMs } : {}),
    steps: 4,
    step: stepMap[params.status],
    stepProgress: progressMap[params.status],
    trailingText: `${params.headCount} head`,
    detailAccent: isWarning ? 'Field check needed' : params.status === 'flying' ? 'In flight' : undefined,
    detailAccentTone: isWarning ? 'warning' : 'positive',
    actions: [
      { label: params.status === 'complete' ? 'Replay drive' : 'Open herding', deepLink: params.status === 'complete' ? `/dashboard/replay?move=${params.moveId}&farm=${params.farmId}` : `/dashboard/herding?farm=${params.farmId}` },
    ],
  }
}

/** Builds a complete Craft Live Activity state for a drone scouting sortie. */
export function buildFlightActivityState(params: {
  farmId: number
  flightId: number
  fieldName: string
  purposeLabel: string
  status: 'scheduled' | 'in_progress' | 'complete' | 'failed'
  hectaresCovered?: number
  highFindings?: number
  totalFindings?: number
  durationMinutes?: number
}): CraftActivityState {
  const step = params.status === 'scheduled' ? 1 : params.status === 'in_progress' ? 2 : 3
  const progress = params.status === 'scheduled' ? 0.2 : params.status === 'in_progress' ? 0.65 : 1
  const high = params.highFindings ?? 0
  const total = params.totalFindings ?? 0
  const statusText = params.status === 'scheduled'
    ? 'Flight scheduled'
    : params.status === 'in_progress'
      ? 'Drone scouting active'
      : params.status === 'failed'
        ? 'Flight did not complete'
        : high > 0
          ? `Flight complete · ${high} high-severity`
          : 'Flight complete'

  return {
    status: statusText,
    detail: `${params.fieldName} · ${params.purposeLabel}`,
    staleStatus: 'Awaiting telemetry',
    durationSeconds: Math.max(0, Math.round((params.durationMinutes ?? 0) * 60)),
    progress,
    steps: 3,
    step,
    stepProgress: progress,
    trailingText: params.hectaresCovered ? `${params.hectaresCovered} ha` : total > 0 ? `${total} findings` : 'Live',
    detailAccent: high > 0 ? `${high} high priority` : params.status === 'failed' ? 'Review drone' : 'On schedule',
    detailAccentTone: high > 0 || params.status === 'failed' ? 'warning' : 'positive',
    actions: [
      {
        label: high > 0 ? 'Inspect findings' : 'Open flights',
        deepLink: high > 0
          ? `/dashboard/detections?farm=${params.farmId}&severity=high`
          : `/dashboard/flights?farm=${params.farmId}`,
      },
    ],
  }
}

/**
 * Persists the authoritative Live Activity state, emits a live SSE update to the
 * holding's web console dock, and pushes the full `craftActivityState` payload
 * via APNs (`@stacksjs/push` `sendLiveActivity`) to any registered iOS tokens.
 */
export async function publishLiveActivityUpdate(params: {
  farmId: number
  kind: LiveActivityKind
  entityId: string
  title: string
  href: string
  state: CraftActivityState
  event?: 'update' | 'end'
  staleAfterSeconds?: number
  alert?: { title?: string, body: string, sound?: string }
  workerId?: string
  isDemo?: boolean
  now?: Date
  apnsCredentials?: APNSConfig
  liveActivitySender?: typeof sendLiveActivity
}): Promise<{ snapshot: LiveActivitySnapshot, push: LiveActivityPushResult }> {
  const now = params.now ?? new Date()
  const event = params.event ?? 'update'
  const entityId = cleanEntityId(params.entityId)
  const craftPayload = craftActivityState(params.state)
  const staleAt = event === 'end'
    ? null
    : new Date(now.getTime() + (params.staleAfterSeconds ?? 30 * 60) * 1000).toISOString()

  const farmRow = await Promise.resolve(
    db.selectFrom('farms').select(['name']).where('id', '=', params.farmId).executeTakeFirst() as Promise<{ name?: unknown } | undefined>,
  ).catch(() => undefined)
  const farmName = String(farmRow?.name ?? `#${params.farmId}`)

  // Locate every registered Craft iOS token subscribed to this holding entity.
  const matchingTokens = opsKvList<RegisteredLiveActivityToken>(NS_LIVE_TOKENS, now.getTime())
    .filter(r => r.value.farmId === params.farmId && r.value.kind === params.kind && r.value.entityId === entityId)

  const snapshot: LiveActivitySnapshot = {
    id: `${params.farmId}:${params.kind}:${entityId}`,
    farmId: params.farmId,
    farmName,
    kind: params.kind,
    entityId,
    title: params.title.slice(0, 120),
    href: params.href.startsWith('/') && !params.href.startsWith('//') ? params.href : '/dashboard/notifications',
    event,
    state: params.state,
    craftPayload,
    updatedAt: now.toISOString(),
    staleAt,
    hasAppleToken: matchingTokens.length > 0,
    ...(params.workerId ? { workerId: params.workerId } : {}),
    ...(params.isDemo ? { isDemo: true } : {}),
  }

  opsKvSet(
    NS_LIVE_STATES,
    stateKey(params.farmId, params.kind, entityId),
    snapshot,
    event === 'end' ? ENDED_STATE_TTL_SECONDS : ACTIVE_STATE_TTL_SECONDS,
    now.getTime(),
  )

  try {
    publishHoldingEvent(params.farmId, 'live_activity.updated', {
      id: snapshot.id,
      farmId: snapshot.farmId,
      farmName: snapshot.farmName,
      kind: snapshot.kind,
      entityId: snapshot.entityId,
      title: snapshot.title,
      href: snapshot.href,
      event: snapshot.event,
      state: snapshot.state,
      updatedAt: snapshot.updatedAt,
    })
  }
  catch {
    // Live SSE broadcast is best-effort.
  }

  const push: LiveActivityPushResult = { attempted: 0, delivered: 0, pruned: 0, skippedUnconfigured: false }
  if (matchingTokens.length === 0)
    return { snapshot, push }

  const sender = params.liveActivitySender ?? sendLiveActivity
  const rawTokens = matchingTokens.map(t => t.value.apnsToken)
  push.attempted = rawTokens.length

  try {
    const res = await sender(rawTokens, {
      event,
      contentState: craftPayload,
      timestamp: now,
      ...(staleAt ? { staleDate: new Date(staleAt) } : {}),
      ...(event === 'end' ? { dismissalDate: new Date(now.getTime() + 5 * 60_000) } : {}),
      ...(params.alert ? { alert: params.alert } : {}),
      priority: 'high',
      relevanceScore: params.state.detailAccentTone === 'warning' ? 100 : 75,
    }, params.apnsCredentials)

    if (!res.success && /APNs requires|not configured|missing/i.test(String(res.message ?? ''))) {
      push.skippedUnconfigured = true
      return { snapshot, push }
    }

    const perToken = Array.isArray(res.data?.results) ? res.data.results : []
    for (let i = 0; i < matchingTokens.length; i++) {
      const entry = matchingTokens[i]!
      const outcome = perToken[i]
      if (outcome?.success || (perToken.length === 0 && res.success)) {
        push.delivered++
        if (event === 'end') {
          opsKvDeleteKeys(NS_LIVE_TOKENS, [entry.key])
        }
        else {
          opsKvSet(NS_LIVE_TOKENS, entry.key, { ...entry.value, lastPushedAt: now.toISOString() }, TOKEN_TTL_SECONDS, now.getTime())
        }
        await recordNotificationDelivery({
          userId: entry.value.userId,
          channel: 'push',
          recipient: `apns-live:${entry.value.id}`,
          subject: snapshot.title,
          body: snapshot.state.status,
          status: 'sent',
          sentAt: now.toISOString(),
          metadata: { transport: 'live_activity', kind: params.kind, entityId, event, farmId: params.farmId },
        }).catch(() => {})
      }
      else if (outcome && isUnregisteredApplePush(outcome)) {
        opsKvDeleteKeys(NS_LIVE_TOKENS, [entry.key])
        push.pruned++
        await recordNotificationDelivery({
          userId: entry.value.userId,
          channel: 'push',
          recipient: `apns-live:${entry.value.id}`,
          subject: snapshot.title,
          body: snapshot.state.status,
          status: 'failed',
          sentAt: now.toISOString(),
          error: outcome.reason || `HTTP ${outcome.status}`,
          metadata: { transport: 'live_activity', kind: params.kind, entityId, pruned: true },
        }).catch(() => {})
      }
    }
  }
  catch (error) {
    log.warn(`[live-activity] APNs push failed for ${snapshot.id}: ${error instanceof Error ? error.message : String(error)}`)
  }

  return { snapshot, push }
}

/**
 * Returns every currently active Live Activity across the signed-in user's
 * accessible holdings, combining tracked state records with live SQLite/KV
 * lone-worker shifts, active herding drives, and in-progress flights.
 */
export async function listActiveLiveActivitiesForUser(
  userId: number,
  email: string,
  emailVerified: boolean,
  now = new Date(),
): Promise<LiveActivitySnapshot[]> {
  const holdings = await accessibleFarmsFor(userId, email, emailVerified)
  if (holdings.length === 0)
    return []

  const holdingById = new Map(holdings.map(h => [h.id, h]))
  const userTokens = opsKvList<RegisteredLiveActivityToken>(NS_LIVE_TOKENS, now.getTime(), false, `${userId}:`)
  const tokenIndex = new Set(userTokens.map(t => `${t.value.farmId}:${t.value.kind}:${t.value.entityId}`))
  const byId = new Map<string, LiveActivitySnapshot>()

  // 1. Persisted active live-activity states for accessible holdings (strictly role-scoped).
  const selfActor = String(email || `user:${userId}`)
  for (const h of holdings) {
    const canSeeAllSecurity = hasHoldingScopePermission(h, 'security:read')
    const canSeeHerding = hasHoldingScopePermission(h, 'herding:read')
    const canSeeFlights = hasHoldingScopePermission(h, 'flights:read')
    const stored = opsKvList<LiveActivitySnapshot>(NS_LIVE_STATES, now.getTime(), false, `${h.id}:`)
    for (const row of stored) {
      const snap = row.value
      if (snap.event === 'end')
        continue
      if (snap.kind === 'lone_worker' && !canSeeAllSecurity) {
        if (!snap.workerId || snap.workerId.toLowerCase() !== selfActor.toLowerCase())
          continue
      }
      if (snap.kind === 'herd_move' && !canSeeHerding)
        continue
      if (snap.kind === 'flight' && !canSeeFlights)
        continue
      byId.set(snap.id, { ...snap, hasAppleToken: snap.hasAppleToken || tokenIndex.has(snap.id) })
    }
  }

  // 2. Derive live lone-worker shifts and active herding drives that may not have a cached state yet.
  for (const h of holdings) {
    const canSeeAllSecurity = hasHoldingScopePermission(h, 'security:read')
    if (canSeeAllSecurity || hasHoldingScopePermission(h, 'lone_worker:self')) {
      const shifts = listLoneWorkerSessions(h.id)
        .filter(s => s.status !== 'closed' && (canSeeAllSecurity || isLoneWorker(s, selfActor)))
      for (const s of shifts) {
        const id = `${h.id}:lone_worker:${s.id}`
        const state = buildLoneWorkerActivityState({
          farmId: h.id,
          sessionId: s.id,
          taskLabel: s.taskType.replace(/_/g, ' '),
          locationLabel: s.locationLabel,
          startedAt: s.startedAt,
          nextDueAt: s.nextDueAt,
          status: s.status,
          now,
        })
        byId.set(id, {
          id,
          farmId: h.id,
          farmName: h.name,
          kind: 'lone_worker',
          entityId: s.id,
          title: `${h.name} · ${s.locationLabel}`,
          href: `/dashboard/security?farm=${h.id}`,
          event: 'update',
          state,
          craftPayload: craftActivityState(state),
          updatedAt: s.lastCheckInAt || s.startedAt,
          staleAt: s.nextDueAt,
          hasAppleToken: tokenIndex.has(id),
          workerId: s.workerId,
        })
      }
    }

    if (hasHoldingScopePermission(h, 'herding:read')) {
      let activeMoves: Array<Record<string, unknown>> = []
      try {
        activeMoves = await db.selectFrom('herd_moves')
          .select(['id', 'farm_id', 'herd_id', 'from_field_id', 'to_field_id', 'status', 'started_at', 'head_before'])
          .where('farm_id', '=', h.id)
          .where('status', 'in', ['flying', 'authorised'])
          .orderBy('id', 'desc')
          .limit(3)
          .execute() as Array<Record<string, unknown>>
      }
      catch {
        activeMoves = []
      }
      for (const m of activeMoves) {
        const moveId = Number(m.id)
        const id = `${h.id}:herd_move:${moveId}`
        if (byId.has(id))
          continue
        const state = buildHerdMoveActivityState({
          farmId: h.id,
          moveId,
          herdName: `Herd #${Number(m.herd_id ?? 0)}`,
          fromField: `Field #${Number(m.from_field_id ?? 0)}`,
          toField: `Field #${Number(m.to_field_id ?? 0)}`,
          headCount: Number(m.head_before ?? 0),
          status: String(m.status) === 'flying' ? 'flying' : 'authorised',
          startedAt: m.started_at ? String(m.started_at) : null,
          now,
        })
        byId.set(id, {
          id,
          farmId: h.id,
          farmName: h.name,
          kind: 'herd_move',
          entityId: String(moveId),
          title: `${h.name} · Drive #${moveId}`,
          href: `/dashboard/herding?farm=${h.id}`,
          event: 'update',
          state,
          craftPayload: craftActivityState(state),
          updatedAt: String(m.started_at || now.toISOString()),
          staleAt: null,
          hasAppleToken: tokenIndex.has(id),
        })
      }
    }
  }

  return [...byId.values()]
    .filter(item => holdingById.has(item.farmId))
    .sort((a, b) => Number(b.state.detailAccentTone === 'warning') - Number(a.state.detailAccentTone === 'warning') || b.updatedAt.localeCompare(a.updatedAt))
    .slice(0, 6)
}
