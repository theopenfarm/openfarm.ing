import type { ContractorWorkTicket } from '../../Support/fleet/contractor-tickets'
import { Action } from '@stacksjs/actions'
import { rateLimit } from '@stacksjs/router'
import { farmFor } from '../../Support/dashboard'
import { buildAdrUn3481Manifest, evaluateBatteryPackSoH } from '../../Support/fleet/battery-lifecycle'
import { completeContractorTicket, contractorTicketsToCsv, createContractorTicket, listContractorTickets } from '../../Support/fleet/contractor-tickets'
import { isSameOriginRequest, sameOriginRejection } from '../../Support/sameOrigin'
import { resolveHoldingApiActor } from '../../Support/session'

const PRIVATE_JSON = { 'Cache-Control': 'private, no-store', 'Vary': 'Cookie, Authorization' }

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
      ? body.packs
      : [{
          packSerial: String(body.packSerial ?? 'BAT-A-01'),
          nominalWh: Number(body.nominalWh ?? 222),
          nominalCapacityAh: Number(body.nominalCapacityAh ?? 10),
          measuredCapacityAh: Number(body.measuredCapacityAh ?? 9.1),
          cycleCount: Number(body.cycleCount ?? 85),
          cellInternalResistanceMOhm: Number(body.cellInternalResistanceMOhm ?? 5.4),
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
    const actor = await resolveHoldingApiActor(request as unknown as { headers: Headers }, 'fleet:read')
    if (!actor)
      return Response.json({ ok: false, message: 'Sign in required.' }, { status: 401, headers: PRIVATE_JSON })

    const farmId = actor.farmId ?? Number((await farmFor(actor.userId))?.id ?? 1)
    const tickets = listContractorTickets(farmId)
    if (String(request.get('format') ?? '').toLowerCase() === 'csv') {
      return new Response(contractorTicketsToCsv(tickets), {
        status: 200,
        headers: {
          ...PRIVATE_JSON,
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': 'attachment; filename="maschinenring-tickets.csv"',
        },
      })
    }
    return Response.json({ ok: true, data: { tickets } }, { headers: PRIVATE_JSON })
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
    const actor = await resolveHoldingApiActor(request as unknown as { headers: Headers }, 'fleet:read')
    if (!actor)
      return Response.json({ ok: false, message: 'Sign in required.' }, { status: 401, headers: PRIVATE_JSON })

    const body = getBody(request)
    const farmId = actor.farmId ?? Number((await farmFor(actor.userId))?.id ?? 1)
    const contractorName = String(body.contractorName ?? request.get('contractor_name') ?? '').trim()
    if (!contractorName)
      return Response.json({ ok: false, message: 'Provide contractorName.' }, { status: 422, headers: PRIVATE_JSON })

    const ticket = createContractorTicket({
      farmId,
      contractorName,
      taskKind: (body.taskKind ?? 'spot_spraying') as ContractorWorkTicket['taskKind'],
      fieldName: String(body.fieldName ?? 'North Field'),
      plannedHectares: Number(body.plannedHectares ?? 24),
      rateEurPerHa: Number(body.rateEurPerHa ?? 28),
    })
    return Response.json({ ok: true, data: ticket }, { status: 201, headers: PRIVATE_JSON })
  },
})

export const ContractorTicketCompleteAction = new Action({
  name: 'ContractorTicketCompleteAction',
  description: 'Verify geotagged completion and seal a SHA-256 proof-of-work receipt for a contractor ticket',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()
    await rateLimit('fleet-contractor-complete', 30).per('minute')
    const actor = await resolveHoldingApiActor(request as unknown as { headers: Headers }, 'fleet:read')
    if (!actor)
      return Response.json({ ok: false, message: 'Sign in required.' }, { status: 401, headers: PRIVATE_JSON })

    const body = getBody(request)
    const farmId = actor.farmId ?? Number((await farmFor(actor.userId))?.id ?? 1)
    const ticketId = String(body.ticketId ?? request.get('ticket_id') ?? '').trim()
    if (!ticketId)
      return Response.json({ ok: false, message: 'Provide ticketId.' }, { status: 422, headers: PRIVATE_JSON })

    const completed = completeContractorTicket({
      farmId,
      ticketId,
      actualHectares: Number(body.actualHectares ?? 24),
      geofenceVerified: body.geofenceVerified !== false,
      windCompliant: body.windCompliant !== false,
    })
    if (!completed)
      return Response.json({ ok: false, message: 'Ticket not found for this holding.' }, { status: 404, headers: PRIVATE_JSON })

    return Response.json({ ok: true, data: completed }, { headers: PRIVATE_JSON })
  },
})

export default BatteryLifecycleAction
