import type { LivestockDispatchActivity } from '../../Support/herding/veterinary-withdrawal'
import { Action } from '@stacksjs/actions'
import { rateLimit } from '@stacksjs/router'
import { farmFor } from '../../Support/dashboard'
import { planRotationalGrazing } from '../../Support/herding/grazing-planner'
import { checkVeterinaryDispatchClearance, listVeterinaryTreatments, recordVeterinaryTreatment } from '../../Support/herding/veterinary-withdrawal'
import { isSameOriginRequest, sameOriginRejection } from '../../Support/sameOrigin'
import { openFarmProblemResponse } from '../../Support/security/evidence-sanitizer'
import { recordHoldingAudit } from '../../Support/security/holding-audit'
import { resolveHoldingApiActor } from '../../Support/session'

const PRIVATE_JSON = { 'Cache-Control': 'private, no-store', 'Vary': 'Cookie, Authorization' }

function getBody(request: RequestInstance): Record<string, any> {
  return (request as unknown as { jsonBody?: Record<string, any> }).jsonBody ?? {}
}

export const GrazingPlanAction = new Action({
  name: 'GrazingPlanAction',
  description: 'Calculate rotational pasture carrying capacity, grazing days, GVE/ha, and DueV 170 kg N compliance',
  method: 'POST',

  async handle(request: RequestInstance) {
    await rateLimit('herding-grazing-plan', 60).per('minute')
    const body = getBody(request)
    const data = planRotationalGrazing({
      paddockName: String(body.paddockName ?? 'North Pasture'),
      paddockHectares: Number(body.paddockHectares ?? 8.5),
      preGrazingCoverKgDmHa: Number(body.preGrazingCoverKgDmHa ?? 2850),
      targetResidualKgDmHa: body.targetResidualKgDmHa !== undefined ? Number(body.targetResidualKgDmHa) : 1500,
      dailyGrowthKgDmHa: body.dailyGrowthKgDmHa !== undefined ? Number(body.dailyGrowthKgDmHa) : 45,
      headCount: Number(body.headCount ?? 45),
      averageLiveweightKg: Number(body.averageLiveweightKg ?? 620),
    })
    return Response.json({ ok: true, data })
  },
})

export const VeterinaryClearanceAction = new Action({
  name: 'VeterinaryClearanceAction',
  description: 'Check TAMG veterinary milk/meat withdrawal clearance and 6-month antibiotic therapy frequency',
  method: 'GET',

  async handle(request: RequestInstance) {
    await rateLimit('herding-vet-get', 60).per('minute')
    const actor = await resolveHoldingApiActor(request as unknown as { headers: Headers }, 'fmis:read')
    if (!actor)
      return openFarmProblemResponse({ status: 401, code: 'unauthorized', title: 'Authentication required', detail: 'Sign in required.' })

    const farmId = actor.farmId ?? Number((await farmFor(actor.userId))?.id ?? 1)
    const herdId = Number(request.get('herd_id') ?? 1)
    const activity = (request.get('activity') ?? 'milk_delivery') as LivestockDispatchActivity
    const clearance = checkVeterinaryDispatchClearance(farmId, herdId, activity)
    const treatments = listVeterinaryTreatments(farmId)
    return Response.json({ ok: true, data: { clearance, treatments } }, { headers: PRIVATE_JSON })
  },
})

export const VeterinaryTreatmentRecordAction = new Action({
  name: 'VeterinaryTreatmentRecordAction',
  description: 'Record a TAMG veterinary/antibiotic treatment and lock milk/meat dispatch until withdrawal expires',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()
    await rateLimit('herding-vet-create', 40).per('minute')
    const actor = await resolveHoldingApiActor(request as unknown as { headers: Headers }, 'fmis:read')
    if (!actor)
      return openFarmProblemResponse({ status: 401, code: 'unauthorized', title: 'Authentication required', detail: 'Sign in required.' })

    const body = getBody(request)
    const farmId = actor.farmId ?? Number((await farmFor(actor.userId))?.id ?? 1)
    const productName = String(body.productName ?? '').trim()
    if (!productName)
      return openFarmProblemResponse({ status: 422, code: 'missing_product', title: 'Missing productName', detail: 'Provide veterinary productName.' })

    const record = recordVeterinaryTreatment({
      farmId,
      herdId: Number(body.herdId ?? 1),
      herdName: body.herdName ? String(body.herdName) : undefined,
      productName,
      activeSubstance: body.activeSubstance ? String(body.activeSubstance) : undefined,
      isAntibiotic: body.isAntibiotic !== false,
      treatedHeadCount: Number(body.treatedHeadCount ?? 2),
      totalHerdHeadCount: Number(body.totalHerdHeadCount ?? 50),
      treatmentDays: Number(body.treatmentDays ?? 3),
      milkWithdrawalDays: body.milkWithdrawalDays !== undefined ? Number(body.milkWithdrawalDays) : 5,
      meatWithdrawalDays: body.meatWithdrawalDays !== undefined ? Number(body.meatWithdrawalDays) : 28,
      administeredAt: body.administeredAt ? String(body.administeredAt) : undefined,
    })
    recordHoldingAudit(farmId, {
      actor: actor.email ?? `key:${actor.apiKeyId ?? 'api'}`,
      action: 'livestock.tamg_treatment_recorded',
      target: `herd:${record.herdId}`,
      metadata: { productName: record.productName, milkWithdrawalDays: record.milkWithdrawalDays, meatWithdrawalDays: record.meatWithdrawalDays },
    })
    return Response.json({ ok: true, data: record }, { status: 201, headers: PRIVATE_JSON })
  },
})

export default GrazingPlanAction
