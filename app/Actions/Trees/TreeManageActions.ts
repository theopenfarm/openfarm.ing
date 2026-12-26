import { Action } from '@stacksjs/actions'
import { rateLimit } from '@stacksjs/router'
import { accessibleFarmsFor, hasHoldingScopePermission } from '../../Support/dashboard'
import { holdingId } from '../../Support/farmer-ownership'
import { seeOther, wantsHtml } from '../../Support/formResponse'
import { holdingForAction, refuseHolding } from '../../Support/holding-request'
import { isSameOriginRequest, sameOriginRejection } from '../../Support/sameOrigin'
import { userFromNativeRequest } from '../../Support/session'
import { syncOfferingPaymentProduct } from '../../Support/trees/billing'
import { queueTreeJournalUpdateEmails, queueTreeShipmentDispatchedEmail } from '../../Support/trees/notifications'
import {
  buildTreeShipmentsCsv,
  bulkDispatchTreeShipmentsForHolding,
  createTreeOfferingForHolding,
  createTreeShipmentForHolding,
  createTreeUpdateForHolding,
  readTreeOfferingInput,
  readTreeShipmentInput,
  readTreeShipmentUpdateInput,
  readTreeUpdateInput,
  setTreeOfferingStatusForHolding,
  TREE_OFFERING_STATUSES,
  updateTreeOfferingForHolding,
  updateTreeShipmentForHolding,
} from '../../Support/trees/catalog'
import type { TreeOfferingStatus } from '../../Support/trees/catalog'

const PRIVATE_JSON = { 'Cache-Control': 'private, no-store', 'Vary': 'Cookie, Authorization' }
const PAGE = '/dashboard/trees'

const REFUSALS = {
  invalid: { status: 422, message: 'Check the tree details, price, shipments per year, and harvest months.' },
  notfound: { status: 404, message: 'Holding, tree offering, or shipment not found.' },
  field_not_found: { status: 404, message: 'Selected orchard field was not found on this holding.' },
} as const

function refuse(request: RequestInstance, reason: keyof typeof REFUSALS, farmId?: number): Response {
  if (wantsHtml(request))
    return seeOther(`${PAGE}?${farmId ? `farm=${farmId}&` : ''}e=${reason}`, request)
  return Response.json({ ok: false, message: REFUSALS[reason].message }, { status: REFUSALS[reason].status, headers: PRIVATE_JSON })
}

async function resolveManager(request: RequestInstance): Promise<{ farmId: number, userId: number } | Response> {
  if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
    return sameOriginRejection()
  await rateLimit('tree-manage', 60).per('minute')
  const farmer = await userFromNativeRequest(request as unknown as { headers: Headers })
  if (!farmer?.id)
    return wantsHtml(request) ? seeOther('/login?next=/dashboard/trees', request) : Response.json({ ok: false, message: 'Sign in required.' }, { status: 401, headers: PRIVATE_JSON })
  const farmId = holdingId(request.get('farm_id'))
  const farm = (await accessibleFarmsFor(Number(farmer.id), farmer.email, farmer.emailVerified)).find(holding => holding.id === farmId)
  if (!farm || !hasHoldingScopePermission(farm, 'fields:write'))
    return refuse(request, 'notfound')
  return { farmId: farm.id, userId: Number(farmer.id) }
}

export const TreeOfferingCreateAction = new Action({
  name: 'TreeOfferingCreateAction',
  description: 'Create an adoptable orchard tree subscription offering on a farmer holding',
  method: 'POST',

  async handle(request: RequestInstance) {
    const access = await resolveManager(request)
    if (access instanceof Response)
      return access
    const input = readTreeOfferingInput(key => request.get(key))
    if (!input)
      return refuse(request, 'invalid', access.farmId)
    try {
      const created = await createTreeOfferingForHolding(access.farmId, input)
      await syncOfferingPaymentProduct(created.id)
      return wantsHtml(request)
        ? seeOther(`${PAGE}?farm=${access.farmId}&ok=tree_created`, request)
        : Response.json({ ok: true, id: created.id, slug: created.slug }, { status: 201, headers: PRIVATE_JSON })
    }
    catch (err) {
      if (err instanceof Error && err.message === 'field_not_found')
        return refuse(request, 'field_not_found', access.farmId)
      return refuse(request, 'invalid', access.farmId)
    }
  },
})

export const TreeOfferingUpdateAction = new Action({
  name: 'TreeOfferingUpdateAction',
  description: 'Update an adoptable orchard tree offering on a farmer holding',
  method: 'POST',

  async handle(request: RequestInstance) {
    const access = await resolveManager(request)
    if (access instanceof Response)
      return access
    const offeringId = holdingId(request.getParam('id'))
    const input = readTreeOfferingInput(key => request.get(key))
    if (!offeringId || !input)
      return refuse(request, 'invalid', access.farmId)
    // A request that names no position leaves the tree where it stands.
    const keepPosition = request.get('latitude') == null && request.get('longitude') == null
    const result = await updateTreeOfferingForHolding(access.farmId, offeringId, input, { keepPosition })
    if (!result.updated)
      return refuse(request, 'notfound', access.farmId)
    await syncOfferingPaymentProduct(offeringId, { rotatePrice: result.priceChanged })
    return wantsHtml(request)
      ? seeOther(`${PAGE}?farm=${access.farmId}&ok=tree_saved`, request)
      : Response.json({ ok: true, id: offeringId }, { headers: PRIVATE_JSON })
  },
})

export const TreeUpdateCreateAction = new Action({
  name: 'TreeUpdateCreateAction',
  description: 'Post a seasonal orchard update to an adoptable tree profile',
  method: 'POST',

  async handle(request: RequestInstance) {
    const access = await resolveManager(request)
    if (access instanceof Response)
      return access
    const offeringId = holdingId(request.getParam('id'))
    const input = readTreeUpdateInput(key => request.get(key))
    if (!offeringId || !input)
      return refuse(request, 'invalid', access.farmId)
    const createdId = await createTreeUpdateForHolding(access.farmId, offeringId, access.userId, input)
    if (!createdId)
      return refuse(request, 'notfound', access.farmId)
    await queueTreeJournalUpdateEmails(createdId)
    return wantsHtml(request)
      ? seeOther(`${PAGE}?farm=${access.farmId}&ok=update_posted`, request)
      : Response.json({ ok: true, id: createdId }, { status: 201, headers: PRIVATE_JSON })
  },
})

export const TreeShipmentCreateAction = new Action({
  name: 'TreeShipmentCreateAction',
  description: 'Schedule a harvest shipment box for an adopted tree subscription',
  method: 'POST',

  async handle(request: RequestInstance) {
    const access = await resolveManager(request)
    if (access instanceof Response)
      return access
    const input = readTreeShipmentInput(key => request.get(key))
    if (!input)
      return refuse(request, 'invalid', access.farmId)
    const shipmentId = await createTreeShipmentForHolding(access.farmId, input)
    if (!shipmentId)
      return refuse(request, 'notfound', access.farmId)
    return wantsHtml(request)
      ? seeOther(`${PAGE}?farm=${access.farmId}&ok=shipment_added`, request)
      : Response.json({ ok: true, id: shipmentId }, { status: 201, headers: PRIVATE_JSON })
  },
})

export const TreeShipmentUpdateAction = new Action({
  name: 'TreeShipmentUpdateAction',
  description: 'Update the harvest, packing, or carrier tracking status of a tree shipment',
  method: 'POST',

  async handle(request: RequestInstance) {
    const access = await resolveManager(request)
    if (access instanceof Response)
      return access
    const shipmentId = holdingId(request.getParam('id'))
    const input = readTreeShipmentUpdateInput(key => request.get(key))
    if (!shipmentId || !input)
      return refuse(request, 'invalid', access.farmId)
    const result = await updateTreeShipmentForHolding(access.farmId, shipmentId, input)
    if (!result.updated)
      return refuse(request, 'notfound', access.farmId)
    if (result.transitionedToShipped)
      await queueTreeShipmentDispatchedEmail(shipmentId)
    return wantsHtml(request)
      ? seeOther(`${PAGE}?farm=${access.farmId}&ok=shipment_saved`, request)
      : Response.json({ ok: true, id: shipmentId }, { headers: PRIVATE_JSON })
  },
})

export const TreeOfferingStatusAction = new Action({
  name: 'TreeOfferingStatusAction',
  description: 'Pause, reactivate, or archive an orchard tree offering on a holding',
  method: 'POST',

  async handle(request: RequestInstance) {
    const access = await resolveManager(request)
    if (access instanceof Response)
      return access
    const offeringId = holdingId(request.getParam('id'))
    const rawStatus = String(request.get('status') ?? '').trim().toLowerCase()
    if (!offeringId || !(TREE_OFFERING_STATUSES as readonly string[]).includes(rawStatus))
      return refuse(request, 'invalid', access.farmId)
    const ok = await setTreeOfferingStatusForHolding(access.farmId, offeringId, rawStatus as TreeOfferingStatus)
    if (!ok)
      return refuse(request, 'notfound', access.farmId)
    await syncOfferingPaymentProduct(offeringId)
    return wantsHtml(request)
      ? seeOther(`${PAGE}?farm=${access.farmId}&ok=tree_saved`, request)
      : Response.json({ ok: true, id: offeringId, status: rawStatus }, { headers: PRIVATE_JSON })
  },
})

export const TreeShipmentExportAction = new Action({
  name: 'TreeShipmentExportAction',
  description: 'Export holding tree harvest shipments as an RFC 4180 formula-safe CSV manifest',
  method: 'GET',

  async handle(request: RequestInstance) {
    await rateLimit('tree-shipment-export', 30).per('minute')
    const farmer = await userFromNativeRequest(request as unknown as { headers: Headers })
    if (!farmer?.id)
      return Response.json({ ok: false, message: 'Sign in required.' }, { status: 401, headers: PRIVATE_JSON })

    // The manifest holds names, emails and home addresses: only for whoever ships the boxes.
    const access = await holdingForAction(request, farmer, 'fields:write')
    if (!access.ok)
      return refuseHolding(access, request, PAGE, PRIVATE_JSON)
    const { farm } = access

    const statusFilter = String(request.get('status') ?? '').trim().toLowerCase()
    const csv = await buildTreeShipmentsCsv(farm.id, statusFilter)
    return new Response(csv, {
      status: 200,
      headers: {
        ...PRIVATE_JSON,
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="tree-shipments-farm-${farm.id}.csv"`,
      },
    })
  },
})

export const TreeShipmentBulkDispatchAction = new Action({
  name: 'TreeShipmentBulkDispatchAction',
  description: 'Bulk-advance open harvest shipment boxes on a holding to packed or shipped',
  method: 'POST',

  async handle(request: RequestInstance) {
    const access = await resolveManager(request)
    if (access instanceof Response)
      return access
    const targetRaw = String(request.get('target_status') ?? '').trim().toLowerCase()
    if (targetRaw !== 'packed' && targetRaw !== 'shipped')
      return refuse(request, 'invalid', access.farmId)
    const rawOffering = request.get('tree_offering_id')
    const oneOffering = rawOffering != null && String(rawOffering).trim() !== ''
    const offeringId = oneOffering ? holdingId(rawOffering) : null
    // A tree named badly must not stand for every tree on the holding.
    if (oneOffering && offeringId === null)
      return refuse(request, 'invalid', access.farmId)
    const carrier = String(request.get('carrier') ?? '').trim()
    const notes = String(request.get('notes') ?? '').trim()

    const result = await bulkDispatchTreeShipmentsForHolding(access.farmId, {
      targetStatus: targetRaw,
      offeringId,
      carrier,
      notes,
    })

    for (const shippedId of result.shippedIds)
      await queueTreeShipmentDispatchedEmail(shippedId)

    return wantsHtml(request)
      ? seeOther(`${PAGE}?farm=${access.farmId}&ok=bulk_shipped`, request)
      : Response.json({ ok: true, updated: result.updatedIds.length, shipped: result.shippedIds.length }, { headers: PRIVATE_JSON })
  },
})
