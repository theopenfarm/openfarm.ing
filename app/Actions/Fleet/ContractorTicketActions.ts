import type { ContractorWorkTicket } from '../../Support/fleet/contractor-tickets'
import { Action } from '@stacksjs/actions'
import { db } from '@stacksjs/database'
import { rateLimit } from '@stacksjs/router'
import { savedAccountLocale } from '../../Support/account-preferences'
import { jsonBodyOf } from '../../Support/assessment'
import { completeContractorTicket, contractorTicketsToCsv, createContractorTicket, ImplausibleArea, listContractorTickets, resolveContractorTicketReview } from '../../Support/fleet/contractor-tickets'
import { seeOther, wantsHtml } from '../../Support/formResponse'
import { createInboxNotification, getNotificationSnoozeUntil, isChannelEnabledForUser } from '../../Support/notifications/inbox'
import { sendPushToUser } from '../../Support/notifications/push'
import { publishHoldingEvent } from '../../Support/realtime/stream-hub'
import { isSameOriginRequest, sameOriginRejection } from '../../Support/sameOrigin'
import { formatActorLabel, requireScopedHolding } from '../../Support/session'
import type { SiteLocale } from '../../Support/translations'
import { fillPlaceholders, formatFigure, translationsFor } from '../../Support/translations'

async function notifyContractorTicketUser(params: {
  userId: number
  type: string
  severity: 'high' | 'info'
  /** Written in the language the recipient chose. */
  text: (copy: ReturnType<typeof translationsFor>, locale: SiteLocale) => { title: string, body: string }
  farmId: number
  farmName: string
  href: string
  sourceKey: string
  publishStream?: boolean
}): Promise<void> {
  if (!Number.isSafeInteger(params.userId) || params.userId <= 0)
    return
  try {
    const locale = await savedAccountLocale(params.userId) ?? 'en'
    const { title, body } = params.text(translationsFor(locale), locale)
    if (await isChannelEnabledForUser(params.userId, 'in_app', 'operations')) {
      await createInboxNotification(params.userId, {
        type: params.type,
        category: 'operations',
        severity: params.severity,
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
        severity: params.severity,
        category: 'operations',
      })
    }
    if (params.publishStream) {
      publishHoldingEvent(params.farmId, 'notification.created', {
        title,
        body,
        href: params.href,
        severity: params.severity,
        category: 'operations',
        requiredScope: 'fleet:read',
      })
    }
  }
  catch {}
}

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
    if (ticket.contractorEmail) {
      try {
        const [farmRow, contractorUser] = await Promise.all([
          Promise.resolve(db.selectFrom('farms').select(['name']).where('id', '=', scoped.farmId).executeTakeFirst() as Promise<{ name?: unknown } | undefined>).catch(() => undefined),
          Promise.resolve(db.selectFrom('users').select(['id', 'email_verified_at', 'disabled_at']).where('email', '=', ticket.contractorEmail.toLowerCase()).executeTakeFirst() as Promise<{ id?: unknown, email_verified_at?: unknown, disabled_at?: unknown } | undefined>).catch(() => undefined),
        ])
        const targetUid = Number(contractorUser?.id ?? 0)
        if (targetUid > 0 && !contractorUser?.disabled_at && contractorUser?.email_verified_at) {
          await notifyContractorTicketUser({
            userId: targetUid,
            type: 'contractor.ticket_dispatched',
            severity: 'info',
            text: (copy, locale) => ({
              title: fillPlaceholders(copy.ticketNotices.assigned, { work: ticket.fieldName || copy.enums.contractorTask[ticket.taskKind] }),
              body: `${formatFigure(ticket.plannedHectares, locale)} ha · ${ticket.contractorName}`,
            }),
            farmId: scoped.farmId,
            farmName: String(farmRow?.name ?? ''),
            href: `/dashboard?farm=${scoped.farmId}`,
            sourceKey: `contractor.ticket.created:${ticket.ticketId}`,
          })
        }
      }
      catch {}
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

    try {
      const farmRow = await Promise.resolve(
        db.selectFrom('farms').select(['name', 'user_id']).where('id', '=', scoped.farmId).executeTakeFirst() as Promise<{ name?: unknown, user_id?: unknown } | undefined>,
      ).catch(() => undefined)
      const ownerId = Number(farmRow?.user_id ?? 0)
      if (ownerId > 0 && ownerId !== Number(scoped.actor.userId ?? 0)) {
        const needsReview = completed.status === 'review'
        await notifyContractorTicketUser({
          userId: ownerId,
          type: 'contractor.ticket_completed',
          severity: needsReview ? 'high' : 'info',
          text: (copy, locale) => ({
            title: fillPlaceholders(needsReview ? copy.ticketNotices.review : copy.ticketNotices.completed, { work: completed.fieldName || copy.enums.contractorTask[completed.taskKind] }),
            body: fillPlaceholders(copy.ticketNotices.reported, { person: completed.contractorName, hectares: formatFigure(Number(completed.actualHectares), locale) }),
          }),
          farmId: scoped.farmId,
          farmName: String(farmRow?.name ?? ''),
          href: `/dashboard/fleet?farm=${scoped.farmId}`,
          sourceKey: `contractor.ticket.completed:${completed.ticketId}`,
          publishStream: true,
        })
      }
    }
    catch {}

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
