import type { ContractorWorkTicket } from '../../Support/fleet/contractor-tickets'
import { Action } from '@stacksjs/actions'
import { rateLimit } from '@stacksjs/router'
import { buildAdrUn3481Manifest, evaluateBatteryPackSoH } from '../../Support/fleet/battery-lifecycle'
import { completeContractorTicket, contractorTicketsToCsv, createContractorTicket, listContractorTickets, resolveContractorTicketReview } from '../../Support/fleet/contractor-tickets'
import { seeOther, wantsHtml } from '../../Support/formResponse'
import { isSameOriginRequest, sameOriginRejection } from '../../Support/sameOrigin'
import { formatActorLabel, requireScopedHolding } from '../../Support/session'

function getBody(request: RequestInstance): Record<string, any> {
  return (request as unknown as { jsonBody?: Record<string, any> }).jsonBody ?? {}
}

export const BatteryLifecycleAction = new Action({
  name: 'BatteryLifecycleAction',
  description: 'Evaluate LiPo battery State-of-Health (SoH) and generate an ADR UN3481 road-transport manifest',
  method: 'POST',

  async handle(request: RequestInstance) {
    await rateLimit('fleet-battery-adr', 60).per('minute')
    const body = getBody(request)
    const packs = Array.isArray(body.packs) && body.packs.length > 0
      ? body.packs.slice(0, 100)
      : [{
          packSerial: String(body.packSerial ?? 'BAT-A-01'),
          nominalWh: Number(body.nominalWh ?? 222),
          nominalCapacityAh: Number(body.nominalCapacityAh ?? 10),
          measuredCapacityAh: Number(body.measuredCapacityAh ?? 9.1),
          cycleCount: Number(body.cycleCount ?? 85),
          maxRatedCycles: body.maxRatedCycles !== undefined ? Number(body.maxRatedCycles) : undefined,
          cellInternalResistanceMOhm: Number(body.cellInternalResistanceMOhm ?? 5.4),
          baselineResistanceMOhm: body.baselineResistanceMOhm !== undefined ? Number(body.baselineResistanceMOhm) : undefined,
          highTempStorageHours: body.highTempStorageHours !== undefined ? Number(body.highTempStorageHours) : undefined,
          swollenOrDamaged: Boolean(body.swollenOrDamaged),
        }]

    const assessments = packs.map(evaluateBatteryPackSoH)
    const manifest = buildAdrUn3481Manifest(String(body.vehicleLabel ?? 'Open Farming Service Van 1'), packs)
    return Response.json({ ok: true, data: { assessments, manifest } })
  },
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

    const body = getBody(request)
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
  description: 'Record a contractor ticket\'s outcome and the contractor\'s declarations, with a SHA-256 receipt of what was declared',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()
    await rateLimit('fleet-contractor-complete', 30).per('minute')
    const scoped = await requireScopedHolding(request as unknown as { headers: Headers }, 'fleet:write')
    if (!scoped.ok)
      return scoped.response

    const body = getBody(request)
    const ticketId = String(body.ticketId ?? request.get('ticket_id') ?? '').trim()
    if (!ticketId) {
      if (wantsHtml(request))
        return seeOther(`/dashboard/fleet?farm=${scoped.farmId}&e=ticket`, request)
      return Response.json({ ok: false, message: 'Provide ticketId.' }, { status: 422, headers: scoped.headers })
    }

    const actual = body.actualHectares ?? request.get('actual_hectares')
    const flag = (value: unknown) => value === true || value === 'yes' ? true : value === false || value === 'no' ? false : null
    // The contractor's own answers: nothing here measures them. `geofenceVerified` and
    // `windCompliant` are the names older API clients send.
    const geofenceDeclared = flag(body.geofenceDeclared ?? body.geofenceVerified ?? request.get('geofence_declared'))
    const windDeclared = flag(body.windDeclared ?? body.windCompliant ?? request.get('wind_declared'))
    if (actual == null || !String(actual).trim() || !Number.isFinite(Number(actual)) || Number(actual) < 0
      || typeof actual === 'boolean' || geofenceDeclared == null || windDeclared == null)
      return Response.json({ ok: false, message: 'Provide the area worked and both declarations.' }, { status: 422, headers: scoped.headers })
    const completed = completeContractorTicket({
      farmId: scoped.farmId,
      ticketId,
      actualHectares: Number(actual),
      geofenceDeclared,
      windDeclared,
      declaredBy: formatActorLabel(scoped.actor),
    })
    if (!completed) {
      if (wantsHtml(request))
        return seeOther(`/dashboard/fleet?farm=${scoped.farmId}&e=ticket`, request)
      return Response.json({ ok: false, message: 'Ticket not found or already completed for this holding.' }, { status: 404, headers: scoped.headers })
    }

    if (wantsHtml(request))
      return seeOther(`/dashboard/fleet?farm=${scoped.farmId}&ok=ticket_${completed.status}`, request)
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

    const body = getBody(request)
    const ticketId = String(body.ticketId ?? request.get('ticket_id') ?? '').trim()
    const decision = String(body.decision ?? request.get('decision') ?? '').trim()
    if (!ticketId || (decision !== 'accept' && decision !== 'reject')) {
      if (wantsHtml(request))
        return seeOther(`/dashboard/fleet?farm=${scoped.farmId}&e=ticket`, request)
      return Response.json({ ok: false, message: 'Provide ticketId and a decision of accept or reject.' }, { status: 422, headers: scoped.headers })
    }
    const resolved = resolveContractorTicketReview({
      farmId: scoped.farmId,
      ticketId,
      decision,
      reviewedBy: formatActorLabel(scoped.actor),
    })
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
