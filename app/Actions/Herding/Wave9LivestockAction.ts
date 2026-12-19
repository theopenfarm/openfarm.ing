import { db } from '@stacksjs/database'
import type { LivestockDispatchActivity } from '../../Support/herding/veterinary-withdrawal'
import { Action } from '@stacksjs/actions'
import { rateLimit } from '@stacksjs/router'
import { parseStrictFiniteNumber } from '../../Support/validation-guards'
import { holdingId } from '../../Support/farmer-ownership'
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
      intakePctLiveweight: body.intakePctLiveweight !== undefined ? Number(body.intakePctLiveweight) : undefined,
      startDateIso: body.startDateIso ? String(body.startDateIso) : undefined,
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

    const rawHerdId = request.get('herd_id')
    const herdId = rawHerdId !== undefined && rawHerdId !== null && String(rawHerdId).trim() !== ''
      ? holdingId(rawHerdId)
      : null
    if (herdId === null) {
      return openFarmProblemResponse({ status: 422, code: 'invalid_herd_id', title: 'Invalid herd_id', detail: 'Provide a valid positive integer herd_id.' })
    }
    try {
      const existingHerd = await db.selectFrom('herds').selectAll().where('id', '=', herdId).where('deleted_at', 'is', null).executeTakeFirst() as any
      if (!existingHerd || Number(existingHerd.farm_id) !== scoped.farmId) {
        return openFarmProblemResponse({ status: 403, code: 'herd_out_of_scope', title: 'Herd out of scope', detail: 'Specified herd_id does not belong to this holding.' })
      }
    }
    catch {
      return Response.json({ ok: false, message: 'Subject lookup unavailable.' }, { status: 503, headers: scoped.headers })
    }
    const activity = (request.get('activity') ?? 'milk_delivery') as LivestockDispatchActivity
    const clearance = checkVeterinaryDispatchClearance(scoped.farmId, herdId, activity)
    if (clearance.unavailable)
      return Response.json({ ok: false, clearance }, { status: 503, headers: scoped.headers })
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

    let herdSize = 0
    const rawHerdId = body.herdId ?? body.herd_id
    const herdId = rawHerdId !== undefined && rawHerdId !== null && String(rawHerdId).trim() !== ''
      ? holdingId(rawHerdId)
      : null
    if (herdId === null)
      return openFarmProblemResponse({ status: 422, code: 'invalid_herd_id', title: 'Invalid herdId', detail: 'Provide a valid positive integer herdId.' })
    try {
      const existingHerd = await db.selectFrom('herds').selectAll().where('id', '=', herdId).where('deleted_at', 'is', null).executeTakeFirst() as any
      herdSize = Number(existingHerd?.head_count)
      if (!existingHerd || Number(existingHerd.farm_id) !== farmId)
        return openFarmProblemResponse({ status: 403, code: 'herd_out_of_scope', title: 'Herd out of scope', detail: 'Specified herdId does not belong to this holding.' })
    }
    catch {
      return Response.json({ ok: false, message: 'Subject lookup unavailable.' }, { status: 503, headers: scoped.headers })
    }

    const parseVetNum = (raw: unknown, fallback: number | undefined, label: string, min = 0): number => {
      if (raw === undefined) {
        if (fallback !== undefined)
          return fallback
        throw new RangeError(`${label} is required.`)
      }
      const parsed = parseStrictFiniteNumber(raw, { min })
      if (parsed === null)
        throw new RangeError(`${label} must be a finite number >= ${min}.`)
      return parsed
    }

    let record
    try {
      record = recordVeterinaryTreatment({
        farmId,
        herdId,
        herdName: body.herdName ? String(body.herdName) : undefined,
        productName,
        activeSubstances: body.activeSubstances,
        activeSubstance: body.activeSubstance ? String(body.activeSubstance) : undefined,
        isAntibiotic: body.isAntibiotic !== false,
        treatedHeadCount: parseVetNum(body.treatedHeadCount, undefined, 'treatedHeadCount', 1),
        totalHerdHeadCount: herdSize,
        treatmentDays: parseVetNum(body.treatmentDays, 3, 'treatmentDays', 1),
        milkWithdrawalDays: parseVetNum(body.milkWithdrawalDays, 5, 'milkWithdrawalDays', 0),
        meatWithdrawalDays: parseVetNum(body.meatWithdrawalDays, 28, 'meatWithdrawalDays', 0),
        administeredAt: body.administeredAt ? String(body.administeredAt) : undefined,
        vetPrescriptionRef: body.vetPrescriptionRef ? String(body.vetPrescriptionRef) : undefined,
      })
    }
    catch (error) {
      const invalid = error instanceof RangeError
      return Response.json({ ok: false, message: invalid ? error.message : 'Treatment ledger unavailable.' }, { status: invalid ? 422 : 503, headers: scoped.headers })
    }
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
