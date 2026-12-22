import { randomUUID } from 'node:crypto'
import { opsKvGet, opsKvList, opsKvUpdate } from '../sqlite-kv'
import { recordHoldingAudit } from './holding-audit'

/**
 * Agricultural Lone-Worker Dead-Man Switch & Labor Safety Guard (SVLFG / ArbZG).
 */

export const SOLO_TASK_TYPES = ['forestry_chainsaw', 'slurry_pit_work', 'night_harvest', 'remote_pasture_fencing', 'silo_maintenance'] as const
export type SoloTaskType = typeof SOLO_TASK_TYPES[number]

export interface LoneWorkerSession {
  id: string
  farmId: number
  workerId: string
  taskType: SoloTaskType
  locationLabel: string
  checkInIntervalMinutes: number
  startedAt: string
  lastCheckInAt: string
  nextDueAt: string
  status: 'active' | 'overdue_escalated' | 'closed'
  safetyChecklistVerified: boolean
  /**
   * When the overdue alarm reached the holding: null while it is still owed,
   * so the watchdog retries it on its next run. Absent on sessions escalated
   * before deliveries were tracked.
   */
  escalationDeliveredAt?: string | null
  escalationAttempts?: number
}

export interface LaborSafetyAssessment {
  compliant: boolean
  arbzgDailyLimitBreached: boolean
  restPeriodBreached: boolean
  wbgtHeatRisk: 'normal' | 'caution_breaks' | 'high_heat_stop'
  recommendedRestMinutesPerHour: number
  violations: string[]
}

const NS_LONE = 'holding_lone_worker_sessions'

function loadSessions(farmId: number): LoneWorkerSession[] {
  return opsKvGet<LoneWorkerSession[]>(NS_LONE, String(farmId)) ?? []
}

function pruneSessions(list: LoneWorkerSession[]): LoneWorkerSession[] {
  // Always retain active and overdue_escalated sessions ahead of closed ones during pruning so live dead-man switches cannot be evicted.
  const open = list.filter(s => s.status !== 'closed')
  const closed = list.filter(s => s.status === 'closed')
  const maxClosed = Math.max(0, 50 - open.length)
  return [...(maxClosed > 0 ? closed.slice(-maxClosed) : []), ...open]
}

export function startLoneWorkerSession(input: {
  farmId: number
  workerId: string
  taskType: SoloTaskType
  locationLabel: string
  checkInIntervalMinutes?: number
  ropsAndPtoChecked: boolean
  gasMonitorActive?: boolean
  nowMs?: number
}): { ok: true, session: LoneWorkerSession } | { ok: false, error: string } {
  if (!input.ropsAndPtoChecked) {
    return { ok: false, error: 'SVLFG pre-work ROPS/PTO safety checklist must be verified before starting solo work.' }
  }
  if ((input.taskType === 'slurry_pit_work' || input.taskType === 'silo_maintenance') && !input.gasMonitorActive) {
    return { ok: false, error: 'Personal H2S/CO2 gas monitor is mandatory for solo slurry-pit or silo work.' }
  }

  const nowMs = input.nowMs !== undefined && Number.isFinite(input.nowMs) ? input.nowMs : Date.now()
  const rawInterval = input.checkInIntervalMinutes
  const defaultInterval = input.taskType === 'forestry_chainsaw' ? 20 : 30
  const intervalMin = typeof rawInterval === 'number' && Number.isFinite(rawInterval)
    ? Math.max(10, Math.min(60, Math.floor(rawInterval)))
    : defaultInterval
  const session: LoneWorkerSession = {
    id: `lw_${randomUUID().slice(0, 10)}`,
    farmId: input.farmId,
    workerId: input.workerId.trim(),
    taskType: input.taskType,
    locationLabel: input.locationLabel.trim().slice(0, 120),
    checkInIntervalMinutes: intervalMin,
    startedAt: new Date(nowMs).toISOString(),
    lastCheckInAt: new Date(nowMs).toISOString(),
    nextDueAt: new Date(nowMs + intervalMin * 60_000).toISOString(),
    status: 'active',
    safetyChecklistVerified: true,
  }
  opsKvUpdate<LoneWorkerSession[], LoneWorkerSession>(
    NS_LONE,
    String(input.farmId),
    (current) => ({ value: pruneSessions([...(current ?? []), session]), ttlSeconds: null, result: session }),
    nowMs,
  )

  recordHoldingAudit(input.farmId, {
    actor: session.workerId,
    action: 'safety.lone_worker_started',
    target: `${session.taskType}@${session.locationLabel}`,
    outcome: 'allow',
    metadata: { sessionId: session.id, checkInIntervalMinutes: intervalMin },
  })
  return { ok: true, session }
}

export function listLoneWorkerSessions(farmId: number): LoneWorkerSession[] {
  return loadSessions(farmId)
}

/** Whether a timer is this person's own. */
export function isLoneWorker(session: Pick<LoneWorkerSession, 'workerId'>, worker: string): boolean {
  const caller = worker.trim().toLowerCase()
  return caller.length > 0 && caller === session.workerId.trim().toLowerCase()
}

export function listAllLoneWorkerFarmIds(): number[] {
  return opsKvList<LoneWorkerSession[]>(NS_LONE)
    .map(row => Number(row.key))
    .filter(id => Number.isSafeInteger(id) && id > 0)
}

export function checkInLoneWorkerSession(
  farmId: number,
  sessionId: string,
  workerId: string,
  nowMs = Date.now(),
): { ok: true, session: LoneWorkerSession } | { ok: false, error: string } {
  const result = opsKvUpdate<LoneWorkerSession[], { ok: true, session: LoneWorkerSession } | { ok: false, error: string }>(
    NS_LONE,
    String(farmId),
    (current) => {
      const list = (current ?? []).map(s => ({ ...s }))
      const session = list.find(s => s.id === sessionId)
      if (!session)
        return { value: list, ttlSeconds: null, result: { ok: false, error: 'Lone-worker session not found.' } }
      if (session.status === 'closed')
        return { value: list, ttlSeconds: null, result: { ok: false, error: 'Lone-worker session is already closed.' } }
      if (!isLoneWorker(session, workerId))
        return { value: list, ttlSeconds: null, result: { ok: false, error: 'Check-in denied: lone-worker session belongs to another worker.' } }

      session.lastCheckInAt = new Date(nowMs).toISOString()
      session.nextDueAt = new Date(nowMs + session.checkInIntervalMinutes * 60_000).toISOString()
      session.status = 'active'
      return { value: pruneSessions(list), ttlSeconds: null, result: { ok: true, session: { ...session } } }
    },
    nowMs,
  )
  if (!result.ok)
    return result

  recordHoldingAudit(farmId, {
    actor: workerId.trim() || result.session.workerId,
    action: 'safety.lone_worker_checkin',
    target: `${result.session.taskType}@${result.session.locationLabel}`,
    outcome: 'allow',
    metadata: { sessionId: result.session.id, nextDueAt: result.session.nextDueAt },
  })
  return result
}

export function closeLoneWorkerSession(
  farmId: number,
  sessionId: string,
  workerId: string,
  nowMs = Date.now(),
  options: { allowOwnerOverride?: boolean } = {},
): { ok: true, session: LoneWorkerSession } | { ok: false, error: string } {
  const result = opsKvUpdate<LoneWorkerSession[], { ok: true, session: LoneWorkerSession, wasOwnerOverride: boolean, changed: boolean } | { ok: false, error: string }>(
    NS_LONE,
    String(farmId),
    (current) => {
      const list = (current ?? []).map(s => ({ ...s }))
      const session = list.find(s => s.id === sessionId)
      if (!session)
        return { value: list, ttlSeconds: null, result: { ok: false, error: 'Lone-worker session not found.' } }
      const isSessionOwner = isLoneWorker(session, workerId)
      if (!isSessionOwner && !options.allowOwnerOverride)
        return { value: list, ttlSeconds: null, result: { ok: false, error: 'Close denied: lone-worker session belongs to another worker.' } }
      if (session.status === 'closed')
        return { value: list, ttlSeconds: null, result: { ok: true, session: { ...session }, wasOwnerOverride: false, changed: false } }

      session.lastCheckInAt = new Date(nowMs).toISOString()
      session.status = 'closed'
      return {
        value: pruneSessions(list),
        ttlSeconds: null,
        result: { ok: true, session: { ...session }, wasOwnerOverride: !isSessionOwner && Boolean(options.allowOwnerOverride), changed: true },
      }
    },
    nowMs,
  )
  if (!result.ok)
    return result

  if (result.changed) {
    recordHoldingAudit(farmId, {
      actor: workerId.trim() || result.session.workerId,
      action: result.wasOwnerOverride ? 'safety.lone_worker_owner_override_closed' : 'safety.lone_worker_closed',
      target: `${result.session.taskType}@${result.session.locationLabel}`,
      outcome: result.wasOwnerOverride ? 'warn' : 'allow',
      metadata: { sessionId: result.session.id, ownerOverride: result.wasOwnerOverride, originalWorkerId: result.session.workerId },
    })
  }
  return { ok: true, session: result.session }
}

export function evaluateLoneWorkerCheckIns(farmId: number, nowMs = Date.now()): {
  activeCount: number
  overdueSessions: LoneWorkerSession[]
  newlyOverdueSessions: LoneWorkerSession[]
  /** Overdue sessions whose alarm has not reached the holding yet, newly overdue ones included. */
  undeliveredEscalations: LoneWorkerSession[]
} {
  const { activeCount, overdueSessions, newlyOverdueSessions, undeliveredEscalations } = opsKvUpdate<
    LoneWorkerSession[],
    { activeCount: number, overdueSessions: LoneWorkerSession[], newlyOverdueSessions: LoneWorkerSession[], undeliveredEscalations: LoneWorkerSession[] }
  >(
    NS_LONE,
    String(farmId),
    (current) => {
      const list = (current ?? []).map(s => ({ ...s }))
      const overdue: LoneWorkerSession[] = []
      const newlyOverdue: LoneWorkerSession[] = []
      for (const s of list) {
        const dueMs = Date.parse(s.nextDueAt)
        if (s.status === 'active' && (!Number.isFinite(dueMs) || nowMs > dueMs)) {
          s.status = 'overdue_escalated'
          s.escalationDeliveredAt = null
          s.escalationAttempts = 0
          overdue.push({ ...s })
          newlyOverdue.push({ ...s })
        }
        else if (s.status === 'overdue_escalated') {
          overdue.push({ ...s })
        }
      }
      return {
        value: pruneSessions(list),
        ttlSeconds: null,
        result: {
          activeCount: list.filter(s => s.status === 'active').length,
          overdueSessions: overdue,
          newlyOverdueSessions: newlyOverdue,
          undeliveredEscalations: overdue.filter(s => s.escalationDeliveredAt === null),
        },
      }
    },
    nowMs,
  )
  for (const s of newlyOverdueSessions) {
    recordHoldingAudit(farmId, {
      actor: 'system:deadman_guard',
      action: 'safety.lone_worker_overdue',
      target: `${s.workerId}@${s.locationLabel}`,
      outcome: 'deny',
      metadata: { sessionId: s.id, taskType: s.taskType, dueAt: s.nextDueAt },
    })
  }
  return { activeCount, overdueSessions, newlyOverdueSessions, undeliveredEscalations }
}

/**
 * Record one attempt to deliver a session's overdue alarm. Until one attempt
 * succeeds the session stays undelivered and the watchdog tries again. A
 * session that was closed meanwhile is left as it is.
 */
export function recordLoneWorkerEscalation(farmId: number, sessionId: string, delivered: boolean, nowMs = Date.now()): void {
  opsKvUpdate<LoneWorkerSession[], void>(NS_LONE, String(farmId), (current) => {
    const list = (current ?? []).map(s => ({ ...s }))
    const session = list.find(s => s.id === sessionId)
    if (session && session.status === 'overdue_escalated' && session.escalationDeliveredAt === null) {
      session.escalationAttempts = (session.escalationAttempts ?? 0) + 1
      if (delivered)
        session.escalationDeliveredAt = new Date(nowMs).toISOString()
    }
    return { value: list, ttlSeconds: null, result: undefined }
  }, nowMs)
}

export function evaluateAgriculturalLaborSafety(input: {
  hoursWorkedToday: number
  hoursRestSinceLastShift: number
  wbgtTempC: number
}): LaborSafetyAssessment {
  const violations: string[] = []
  if (
    !Number.isFinite(input.hoursWorkedToday)
    || !Number.isFinite(input.hoursRestSinceLastShift)
    || !Number.isFinite(input.wbgtTempC)
    || input.hoursWorkedToday < 0
    || input.hoursRestSinceLastShift < 0
  ) {
    return {
      compliant: false,
      arbzgDailyLimitBreached: true,
      restPeriodBreached: true,
      wbgtHeatRisk: 'high_heat_stop',
      recommendedRestMinutesPerHour: 30,
      violations: ['Invalid or non-finite labor safety telemetry; fail-closed hold required.'],
    }
  }
  // German ArbZG §3 & §5: max 10 h/day (with averaging), minimum 11 h continuous rest
  const arbzgDailyLimitBreached = input.hoursWorkedToday > 10
  if (arbzgDailyLimitBreached)
    violations.push(`Daily work duration (${input.hoursWorkedToday} h) exceeds ArbZG 10 h statutory ceiling.`)

  const restPeriodBreached = input.hoursRestSinceLastShift < 11
  if (restPeriodBreached)
    violations.push(`Inter-shift rest (${input.hoursRestSinceLastShift} h) is below ArbZG 11 h minimum rest period.`)

  let wbgtHeatRisk: LaborSafetyAssessment['wbgtHeatRisk'] = 'normal'
  let recommendedRestMinutesPerHour = 0
  if (input.wbgtTempC >= 30) {
    wbgtHeatRisk = 'high_heat_stop'
    recommendedRestMinutesPerHour = 30
    violations.push(`WBGT heat-stress index (${input.wbgtTempC} C) >= 30 C: halt strenuous manual outdoor work or enforce 50% shade/hydration rotation.`)
  }
  else if (input.wbgtTempC >= 26) {
    wbgtHeatRisk = 'caution_breaks'
    recommendedRestMinutesPerHour = 15
  }

  return {
    compliant: violations.length === 0,
    arbzgDailyLimitBreached,
    restPeriodBreached,
    wbgtHeatRisk,
    recommendedRestMinutesPerHour,
    violations,
  }
}
