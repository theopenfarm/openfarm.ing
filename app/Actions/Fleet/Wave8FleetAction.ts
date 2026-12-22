import type { ContractorWorkTicket } from '../../Support/fleet/contractor-tickets'
import { Action } from '@stacksjs/actions'
import { rateLimit } from '@stacksjs/router'
import { defineAssessment, jsonBodyOf, maybe, need } from '../../Support/assessment'
import { BATTERY_CARRIAGE, buildAdrUn3481Manifest, evaluateBatteryPackSoH } from '../../Support/fleet/battery-lifecycle'
import { completeContractorTicket, contractorTicketsToCsv, createContractorTicket, ImplausibleArea, listContractorTickets, resolveContractorTicketReview } from '../../Support/fleet/contractor-tickets'
import { seeOther, wantsHtml } from '../../Support/formResponse'
import { isSameOriginRequest, sameOriginRejection } from '../../Support/sameOrigin'
import { formatActorLabel, requireScopedHolding } from '../../Support/session'

export const BatteryLifecycleAction = defineAssessment({
  name: 'BatteryLifecycleAction',
  description: 'Evaluate LiPo battery State-of-Health (SoH) and generate an ADR road-transport manifest (UN3480 for packs alone, UN3481 with or in equipment)',
  path: '/api/fleet/battery-adr',
  limit: 'fleet-battery-adr',
  fields: {
    vehicleLabel: maybe.string({ maxLength: 80 }),
    packs: need.array(need.object({
      packSerial: need.string({ maxLength: 80 }),
      nominalWh: need.number({ min: 0.1, max: 100_000 }),
      nominalCapacityAh: need.number({ min: 0.1, max: 10_000 }),
      measuredCapacityAh: need.number({ min: 0, max: 10_000 }),
      cycleCount: need.integer({ min: 0, max: 100_000 }),
      maxRatedCycles: need.integer({ min: 1, max: 100_000 }),
      cellInternalResistanceMOhm: need.number({ min: 0, max: 100_000 }),
      baselineResistanceMOhm: need.number({ min: 0.01, max: 100_000 }),
      highTempStorageHours: need.number({ min: 0, max: 1_000_000 }),
      swollenOrDamaged: need.boolean(),
      // Left out, the pack travels alone: UN3480.
      carriage: maybe.oneOf(BATTERY_CARRIAGE),
    }), { minItems: 1, maxItems: 100 }),
  },
  evaluate: ({ vehicleLabel, packs }) => ({
    assessments: packs.map(evaluateBatteryPackSoH),
    manifest: buildAdrUn3481Manifest(vehicleLabel ?? '', packs),
  }),
})

export const ContractorTicketListAction = new Action({
  name: 'ContractorTicketListAction',
  description: 'List Machinery Ring (Maschinenring) contractor work tickets in JSON or formula-safe CSV',
  method: 'GET',

  async handle(request: RequestInstance) {
    await rateLimit('fleet-contractor-list', 60).per('minute')
    const scoped = await requireScopedHolding(request as unknown as { headers: Headers }, 'fleet:read')
    if (!scoped.ok)
      return scoped.response

    const tickets = listContractorTickets(scoped.farmId)
    if (String(request.get('format') ?? '').toLowerCase() === 'csv') {
      return new Response(contractorTicketsToCsv(tickets), {
        status: 200,
        headers: {
          ...scoped.headers,
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': 'attachment; filename="maschinenring-tickets.csv"',
        },
      })
    }
    return Response.json({ ok: true, data: { tickets } }, { headers: scoped.headers })
  },
})

export const ContractorTicketCreateAction = new Action({
  name: 'ContractorTicketCreateAction',
  description: 'Dispatch a scoped Machinery Ring / contractor work ticket for a parcel',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()
    await rateLimit('fleet-contractor-create', 30).per('minute')
    const scoped = await requireScopedHolding(request as unknown as { headers: Headers }, 'fleet:write')
    if (!scoped.ok)
      return scoped.response

    const body = jsonBodyOf(request)
    const contractorName = String(body.contractorName ?? request.get('contractor_name') ?? '').trim()
    if (!contractorName) {
      if (wantsHtml(request))
        return seeOther(`/dashboard/fleet?farm=${scoped.farmId}&e=ticket`, request)
      return Response.json({ ok: false, message: 'Provide contractorName.' }, { status: 422, headers: scoped.headers })
    }

    let ticket
    try {
      ticket = createContractorTicket({
        farmId: scoped.farmId,
        contractorName,
        contractorEmail: String(body.contractorEmail ?? request.get('contractor_email') ?? ''),
        taskKind: (body.taskKind ?? request.get('task_kind')) as ContractorWorkTicket['taskKind'],
        fieldName: String(body.fieldName ?? request.get('field_name') ?? '').trim(),
        plannedHectares: Number(body.plannedHectares ?? request.get('planned_hectares')),
        rateEurPerHa: Number(body.rateEurPerHa ?? request.get('rate_eur_per_ha')),
      })
    }
    catch (error) {
      if (!(error instanceof RangeError)) throw error
      if (wantsHtml(request))
        return seeOther(`/dashboard/fleet?farm=${scoped.farmId}&e=ticket`, request)
      return Response.json({ ok: false, message: error.message }, { status: 422, headers: scoped.headers })
    }
    if (wantsHtml(request))
      return seeOther(`/dashboard/fleet?farm=${scoped.farmId}&ok=ticket_created`, request)
    return Response.json({ ok: true, data: ticket }, { status: 201, headers: scoped.headers })
  },
})

export const ContractorTicketCompleteAction = new Action({
  name: 'ContractorTicketCompleteAction',
  description: 'Record a contractor ticket\'s outcome, by the holding or by the contractor it was issued to, and the contractor\'s declarations, with a SHA-256 receipt of what was declared',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()
    await rateLimit('fleet-contractor-complete', 30).per('minute')
    const scoped = await requireScopedHolding(request as unknown as { headers: Headers }, 'fleet:write', { memberScope: 'fleet:ticket' })
    if (!scoped.ok)
      return scoped.response
    // A contractor reports their own tickets, from the overview; whoever runs the fleet records any.
    const ownOnly = !scoped.permits('fleet:write')
    const back = (query: string) => seeOther(`/dashboard${ownOnly ? '' : '/fleet'}?farm=${scoped.farmId}&${query}`, request)

    const body = jsonBodyOf(request)
    const ticketId = String(body.ticketId ?? request.get('ticket_id') ?? '').trim()
    if (!ticketId) {
      if (wantsHtml(request))
        return back('e=ticket')
      return Response.json({ ok: false, message: 'Provide ticketId.' }, { status: 422, headers: scoped.headers })
    }

    const actual = body.actualHectares ?? request.get('actual_hectares')
    const flag = (value: unknown) => value === true || value === 'yes' ? true : value === false || value === 'no' ? false : null
    // The contractor's own answers: nothing here measures them. `geofenceVerified` and
    // `windCompliant` are the names older API clients send.
    const geofenceDeclared = flag(body.geofenceDeclared ?? body.geofenceVerified ?? request.get('geofence_declared'))
    const windDeclared = flag(body.windDeclared ?? body.windCompliant ?? request.get('wind_declared'))
    if (actual == null || !String(actual).trim() || !Number.isFinite(Number(actual)) || Number(actual) < 0
      || typeof actual === 'boolean' || geofenceDeclared == null || windDeclared == null) {
      if (wantsHtml(request))
        return back('e=ticket')
      return Response.json({ ok: false, message: 'Provide the area worked and both declarations.' }, { status: 422, headers: scoped.headers })
    }
    let completed: ContractorWorkTicket | null
    try {
      completed = completeContractorTicket({
        farmId: scoped.farmId,
        ticketId,
        actualHectares: Number(actual),
        geofenceDeclared,
        windDeclared,
        declaredBy: formatActorLabel(scoped.actor),
        ...(ownOnly ? { onlyFor: scoped.actor.email ?? '' } : {}),
      })
    }
    catch (error) {
      if (!(error instanceof ImplausibleArea)) throw error
      if (wantsHtml(request))
        return back('e=ticket_area')
      return Response.json({ ok: false, code: 'implausible_area', message: error.message }, { status: 422, headers: scoped.headers })
    }
    if (!completed) {
      if (wantsHtml(request))
        return back('e=ticket')
      return Response.json({ ok: false, message: 'Ticket not found or already completed for this holding.' }, { status: 404, headers: scoped.headers })
    }

    if (wantsHtml(request))
      return back(`ok=ticket_${completed.status}`)
    return Response.json({ ok: true, data: completed }, { headers: scoped.headers })
  },
})

export const ContractorTicketReviewAction = new Action({
  name: 'ContractorTicketReviewAction',
  description: 'Settle a contractor ticket whose outcome was outside its terms: accept it for billing or reject it',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()
    await rateLimit('fleet-contractor-review', 30).per('minute')
    const scoped = await requireScopedHolding(request as unknown as { headers: Headers }, 'fleet:write')
    if (!scoped.ok)
      return scoped.response

    const body = jsonBodyOf(request)
    const ticketId = String(body.ticketId ?? request.get('ticket_id') ?? '').trim()
    const decision = String(body.decision ?? request.get('decision') ?? '').trim()
    if (!ticketId || (decision !== 'accept' && decision !== 'reject')) {
      if (wantsHtml(request))
        return seeOther(`/dashboard/fleet?farm=${scoped.farmId}&e=ticket`, request)
      return Response.json({ ok: false, message: 'Provide ticketId and a decision of accept or reject.' }, { status: 422, headers: scoped.headers })
    }
    let resolved: ContractorWorkTicket | null
    try {
      resolved = resolveContractorTicketReview({
        farmId: scoped.farmId,
        ticketId,
        decision,
        reviewedBy: formatActorLabel(scoped.actor),
      })
    }
    catch (error) {
      if (!(error instanceof ImplausibleArea)) throw error
      if (wantsHtml(request))
        return seeOther(`/dashboard/fleet?farm=${scoped.farmId}&e=ticket_area`, request)
      return Response.json({ ok: false, code: 'implausible_area', message: error.message }, { status: 422, headers: scoped.headers })
    }
    if (!resolved) {
      if (wantsHtml(request))
        return seeOther(`/dashboard/fleet?farm=${scoped.farmId}&e=ticket`, request)
      return Response.json({ ok: false, message: 'No ticket in review with that id for this holding.' }, { status: 404, headers: scoped.headers })
    }
    if (wantsHtml(request))
      return seeOther(`/dashboard/fleet?farm=${scoped.farmId}&ok=ticket_${resolved.status}`, request)
    return Response.json({ ok: true, data: resolved }, { headers: scoped.headers })
  },
})

export default BatteryLifecycleAction
