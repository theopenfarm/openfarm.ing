import type { LivestockDispatchActivity } from '../../Support/herding/veterinary-withdrawal'
import { Action } from '@stacksjs/actions'
import { rateLimit } from '@stacksjs/router'
import { planRotationalGrazing } from '../../Support/herding/grazing-planner'
import { checkVeterinaryDispatchClearance, listVeterinaryTreatments, recordVeterinaryTreatment } from '../../Support/herding/veterinary-withdrawal'
import { isSameOriginRequest, sameOriginRejection } from '../../Support/sameOrigin'
import { openFarmProblemResponse } from '../../Support/security/evidence-sanitizer'
import { recordHoldingAudit } from '../../Support/security/holding-audit'
import { requireScopedHolding } from '../../Support/session'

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
    const scoped = await requireScopedHolding(request as unknown as { headers: Headers }, 'fmis:read', { problemJson: true })
    if (!scoped.ok)
      return scoped.response

    const herdId = Number(request.get('herd_id') ?? 1)
    const activity = (request.get('activity') ?? 'milk_delivery') as LivestockDispatchActivity
    const clearance = checkVeterinaryDispatchClearance(scoped.farmId, herdId, activity)
    const treatments = listVeterinaryTreatments(scoped.farmId)
    return Response.json({ ok: true, data: { clearance, treatments } }, { headers: scoped.headers })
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
    const scoped = await requireScopedHolding(request as unknown as { headers: Headers }, 'fmis:write', { problemJson: true })
    if (!scoped.ok)
      return scoped.response

    const body = getBody(request)
    const { actor, farmId } = scoped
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
    return Response.json({ ok: true, data: record }, { status: 201, headers: scoped.headers })
  },
})

export default GrazingPlanAction
