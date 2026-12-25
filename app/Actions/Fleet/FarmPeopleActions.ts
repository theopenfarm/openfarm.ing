import { Action } from '@stacksjs/actions'
import { rateLimit } from '@stacksjs/router'
import { AssessmentRefusal, assessmentRefusal, defineAssessment, jsonBodyOf, maybe, need, parseAssessmentInput } from '../../Support/assessment'
import { inBackground } from '../../Support/background'
import { seeOther, wantsHtml, withFarmQuery } from '../../Support/formResponse'
import { buildLoneWorkerActivityState, publishLiveActivityUpdate } from '../../Support/notifications/live-activity'
import { isSameOriginRequest, sameOriginRejection } from '../../Support/sameOrigin'
import { openFarmProblemResponse } from '../../Support/security/evidence-sanitizer'
import { evaluateFarmGovernance } from '../../Support/security/farm-governance'
import { checkInLoneWorkerSession, closeLoneWorkerSession, evaluateAgriculturalLaborSafety, evaluateLoneWorkerCheckIns, isLoneWorker, listLoneWorkerSessions, SOLO_TASK_TYPES, startLoneWorkerSession } from '../../Support/security/lone-worker-safety'
import { evaluateSeasonalCrewCompliance } from '../../Support/security/seasonal-crew-compliance'
import { requireScopedHolding } from '../../Support/session'

export const FarmGovernanceAction = defineAssessment({
  name: 'FarmGovernanceAction',
  description: 'Check German BGB §594a land-lease notice deadlines and ArbZG harvest-crew shift limits',
  path: '/api/security/governance',
  limit: 'security-governance',
  fields: {
    leases: maybe.array(need.object({
      leaseId: need.string(),
      parcelName: need.string(),
      hectares: need.number({ min: 0, max: 100_000 }),
      annualRentEurHa: need.number({ min: 0, max: 1_000_000 }),
      leaseEndDateIso: need.timestamp(),
      noticeLeadDays: maybe.integer({ min: 1, max: 36_500 }),
    })),
    harvestShifts: maybe.array(need.object({
      workerName: need.string(),
      shiftHours: need.number({ min: 0, max: 24 }),
      breakMinutes: need.number({ min: 0, max: 1440 }),
      hoursRestSinceLastShift: need.number({ min: 0, max: 100_000 }),
    })),
  },
  evaluate: (input) => {
    if (!input.leases?.length && !input.harvestShifts?.length)
      throw new AssessmentRefusal('Give at least one lease in leases or one shift in harvestShifts.', ['leases', 'harvestShifts'])
    return evaluateFarmGovernance(input)
  },
})

const loneWorkerFields = {
  // The native apps say `end` for what the console calls `close`.
  operation: maybe.oneOf(['start', 'check_in', 'close', 'end', 'list', 'check_overdue', 'evaluate_labor']),
  sessionId: maybe.string(),
  ownerOverride: maybe.boolean(),
  taskType: maybe.oneOf(SOLO_TASK_TYPES),
  locationLabel: maybe.string({ maxLength: 120 }),
  checkInIntervalMinutes: maybe.number({ min: 10, max: 60 }),
  ropsAndPtoChecked: maybe.boolean(),
  gasMonitorActive: maybe.boolean(),
}

/** Working hours and heat are judged on what was measured, never on a typical day. */
const laborFields = {
  hoursWorkedToday: need.number({ min: 0, max: 24 }),
  hoursRestSinceLastShift: need.number({ min: 0, max: 100_000 }),
  wbgtTempC: need.number({ min: -60, max: 70 }),
}

export const LoneWorkerAction = new Action({
  name: 'LoneWorkerAction',
  description: 'Start SVLFG lone-worker dead-man session, check overdue workers, or evaluate ArbZG/WBGT labor safety',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()
    await rateLimit('security-lone-worker', 60).per('minute')
    const scoped = await requireScopedHolding(request as unknown as { headers: Headers }, 'security:write', { problemJson: true, memberScope: 'lone_worker:self' })
    if (!scoped.ok)
      return wantsHtml(request) ? seeOther('/dashboard?e=noholding', request) : scoped.response

    // The console posts a form, from the overview or the security page; the apps post JSON.
    const fromForm = wantsHtml(request)
    const page = request.get('page') === 'security' ? '/dashboard/security' : '/dashboard'
    const back = (outcome: string) => seeOther(withFarmQuery(`${page}?${outcome}`, scoped.farmId), request)
    // A timer that never started is not "perhaps already over".
    const starting = ['', 'start'].includes(String(request.get('operation') ?? ''))
    const refuse = (problem: Parameters<typeof openFarmProblemResponse>[0], outcome = starting ? 'solo_start' : 'solo') => fromForm ? back(`e=${outcome}`) : openFarmProblemResponse(problem)
    const answer = (data: unknown, outcome: string, status = 200) => fromForm ? back(`ok=${outcome}`) : Response.json({ ok: true, data }, { status, headers: scoped.headers })

    const parsed = parseAssessmentInput(loneWorkerFields, fromForm ? Object.fromEntries(Object.keys(loneWorkerFields).map(key => [key, request.get(key)])) : jsonBodyOf(request))
    if (!parsed.ok) {
      return refuse({
        status: 422,
        code: 'lone_worker_request_unreadable',
        title: 'Lone-worker request cannot be read',
        detail: parsed.error,
      })
    }
    const body = parsed.input
    const op = body.operation ?? 'start'
    if (op === 'evaluate_labor') {
      const labor = parseAssessmentInput(laborFields, jsonBodyOf(request))
      if (!labor.ok)
        return assessmentRefusal(labor)
      return Response.json({ ok: true, data: evaluateAgriculturalLaborSafety(labor.input) }, { headers: scoped.headers })
    }
    if (op === 'check_overdue') {
      if (!scoped.permits('security:write')) {
        return refuse({
          status: 403,
          code: 'lone_worker_overdue_forbidden',
          title: 'Not available to this role',
          detail: 'Checking everyone\'s timers needs permission to manage the holding\'s security.',
        })
      }
      return Response.json({ ok: true, data: evaluateLoneWorkerCheckIns(scoped.farmId) }, { headers: scoped.headers })
    }
    const authenticatedActor = String(scoped.actor.email ?? (scoped.actor.apiKeyId ? `api_key:${scoped.actor.apiKeyId}` : `user:${scoped.actor.userId}`))
    if (op === 'list') {
      // `worker` is the caller, so a second device can find the shift they already started.
      // Who else is out alone, and where, is for those who see the holding's security.
      const everyone = scoped.actor.apiKeyId || scoped.permits('security:read')
      const sessions = listLoneWorkerSessions(scoped.farmId).filter(session => everyone || isLoneWorker(session, authenticatedActor))
      return Response.json({ ok: true, data: { worker: authenticatedActor, sessions } }, { headers: scoped.headers })
    }
    if (op === 'check_in') {
      if (scoped.actor.apiKeyId) {
        return refuse({
          status: 403,
          code: 'lone_worker_human_required',
          title: 'Human operator session required for lone-worker check-in',
          detail: 'Machine API keys cannot submit dead-man check-ins on behalf of a lone worker.',
        })
      }
      const sessionId = body.sessionId ?? ''
      const res = checkInLoneWorkerSession(scoped.farmId, sessionId, authenticatedActor)
      if (!res.ok) {
        return refuse({
          status: res.error.includes('belongs to another worker') ? 403 : 422,
          code: 'lone_worker_checkin_failed',
          title: 'Lone-worker check-in failed',
          detail: res.error,
        })
      }
      inBackground(`lone-worker check-in live activity ${res.session.id}`, () => publishLiveActivityUpdate({
        farmId: scoped.farmId,
        kind: 'lone_worker',
        entityId: res.session.id,
        title: `${scoped.farmName || `#${scoped.farmId}`} · ${res.session.locationLabel}`,
        href: `/dashboard/security?farm=${scoped.farmId}`,
        state: buildLoneWorkerActivityState({
          farmId: scoped.farmId,
          sessionId: res.session.id,
          taskLabel: res.session.taskType.replace(/_/g, ' '),
          locationLabel: res.session.locationLabel,
          startedAt: res.session.startedAt,
          nextDueAt: res.session.nextDueAt,
          status: res.session.status,
        }),
        event: 'update',
        workerId: res.session.workerId,
      }))
      return answer(res.session, 'solo_checked_in')
    }
    // Installed apps send `end`. It must close the shift, or its timer runs out as a false alarm.
    if (op === 'close' || op === 'end') {
      if (scoped.actor.apiKeyId) {
        return refuse({
          status: 403,
          code: 'lone_worker_human_required',
          title: 'Human operator session required to close lone-worker session',
          detail: 'Machine API keys cannot close a lone-worker dead-man session.',
        })
      }
      const sessionId = body.sessionId ?? ''
      const requestedOverride = body.ownerOverride === true
      if (requestedOverride && scoped.accessVia !== 'owner') {
        return refuse({
          status: 403,
          code: 'lone_worker_owner_override_required',
          title: 'Holding owner required for lone-worker override',
          detail: 'Only the holding owner can force-close another worker\'s active lone-worker safety timer.',
        })
      }
      const allowOwnerOverride = requestedOverride && scoped.accessVia === 'owner'
      const res = closeLoneWorkerSession(scoped.farmId, sessionId, authenticatedActor, Date.now(), { allowOwnerOverride })
      if (!res.ok) {
        return refuse({
          status: res.error.includes('belongs to another worker') ? 403 : 422,
          code: 'lone_worker_close_failed',
          title: 'Lone-worker close failed',
          detail: res.error,
        })
      }
      inBackground(`lone-worker end live activity ${res.session.id}`, () => publishLiveActivityUpdate({
        farmId: scoped.farmId,
        kind: 'lone_worker',
        entityId: res.session.id,
        title: `${scoped.farmName || `#${scoped.farmId}`} · ${res.session.locationLabel}`,
        href: `/dashboard/security?farm=${scoped.farmId}`,
        state: buildLoneWorkerActivityState({
          farmId: scoped.farmId,
          sessionId: res.session.id,
          taskLabel: res.session.taskType.replace(/_/g, ' '),
          locationLabel: res.session.locationLabel,
          startedAt: res.session.startedAt,
          nextDueAt: res.session.nextDueAt,
          status: 'closed',
        }),
        event: 'end',
        workerId: res.session.workerId,
      }))
      return answer(res.session, 'solo_ended')
    }

    if (op !== 'start') {
      return refuse({
        status: 422,
        code: 'lone_worker_unknown_operation',
        title: 'Unknown operation',
        detail: 'operation must be start, check_in, close, list, check_overdue or evaluate_labor.',
      })
    }

    // The worker names the task and the place, and ticks the checklist themself: nothing is assumed.
    const { taskType, locationLabel } = body
    if (!taskType || !locationLabel) {
      return refuse({
        status: 422,
        code: 'lone_worker_task_required',
        title: 'Name the task and where it happens',
        detail: `taskType must be one of ${SOLO_TASK_TYPES.join(', ')}, and locationLabel says where the worker will be.`,
      })
    }
    const started = startLoneWorkerSession({
      farmId: scoped.farmId,
      workerId: authenticatedActor,
      taskType,
      locationLabel,
      checkInIntervalMinutes: body.checkInIntervalMinutes,
      ropsAndPtoChecked: body.ropsAndPtoChecked === true,
      gasMonitorActive: body.gasMonitorActive === true,
    })
    if (!started.ok) {
      return refuse({
        status: 422,
        code: 'lone_worker_safety_blocked',
        title: 'Lone-worker safety precondition failed',
        detail: started.error,
      })
    }
    inBackground(`lone-worker start live activity ${started.session.id}`, () => publishLiveActivityUpdate({
      farmId: scoped.farmId,
      kind: 'lone_worker',
      entityId: started.session.id,
      title: `${scoped.farmName || `#${scoped.farmId}`} · ${started.session.locationLabel}`,
      href: `/dashboard/security?farm=${scoped.farmId}`,
      state: buildLoneWorkerActivityState({
        farmId: scoped.farmId,
        sessionId: started.session.id,
        taskLabel: started.session.taskType.replace(/_/g, ' '),
        locationLabel: started.session.locationLabel,
        startedAt: started.session.startedAt,
        nextDueAt: started.session.nextDueAt,
        status: started.session.status,
      }),
      event: 'update',
      workerId: started.session.workerId,
    }))
    return answer(started.session, 'solo_started', 201)
  },
})

export const SeasonalCrewAction = defineAssessment({
  name: 'SeasonalCrewAction',
  description: 'Audit seasonal harvest crew effective hourly pay (MiLoG), SvEV housing deduction cap, and ArbStV bunkroom standards',
  path: '/api/security/seasonal-crew',
  limit: 'security-seasonal-crew',
  fields: {
    crewLabel: maybe.string(),
    workerCount: need.integer({ min: 1, max: 100_000 }),
    hoursWorkedPerWorker: need.number({ min: 0.1, max: 744 }),
    grossPayPerWorkerEur: need.number({ min: 0, max: 1_000_000 }),
    monthlyHousingDeductionEur: need.number({ min: 0, max: 100_000 }),
    bunkroomTotalSqm: need.number({ min: 0, max: 1_000_000 }),
    toiletCount: need.integer({ min: 0, max: 10_000 }),
    // Held to the lower cap for shared rooms unless told each worker has their own.
    sharedBunkroom: maybe.boolean(),
    // Both can only make the check stricter than the statutory figures.
    statutoryMinWageEur: maybe.number({ min: 0, max: 1000 }),
    maxMonthlyHousingDeductionEur: maybe.number({ min: 0.01, max: 100_000 }),
  },
  evaluate: input => evaluateSeasonalCrewCompliance({ ...input, crewLabel: input.crewLabel ?? '' }),
})
