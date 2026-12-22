import { db } from '@stacksjs/database'
import { Action } from '@stacksjs/actions'
import { rateLimit } from '@stacksjs/router'
import { assessmentRefusal, defineAssessment, jsonBodyOf, maybe, need, parseAssessmentInput } from '../../Support/assessment'
import { holdingId } from '../../Support/farmer-ownership'
import { planRotationalGrazing } from '../../Support/herding/grazing-planner'
import { checkVeterinaryDispatchClearance, LIVESTOCK_DISPATCH_ACTIVITIES, listVeterinaryTreatments, recordVeterinaryTreatment } from '../../Support/herding/veterinary-withdrawal'
import { isSameOriginRequest, sameOriginRejection } from '../../Support/sameOrigin'
import { openFarmProblemResponse } from '../../Support/security/evidence-sanitizer'
import { recordHoldingAudit } from '../../Support/security/holding-audit'
import { requireScopedHolding } from '../../Support/session'

export const GrazingPlanAction = defineAssessment({
  name: 'GrazingPlanAction',
  description: 'Calculate rotational pasture carrying capacity, grazing days, GVE/ha, and DueV 170 kg N compliance',
  path: '/api/herding/grazing-plan',
  limit: 'herding-grazing-plan',
  fields: {
    paddockName: maybe.string({ maxLength: 120 }),
    paddockHectares: need.number({ min: 0.01, max: 100_000 }),
    preGrazingCoverKgDmHa: need.number({ min: 0, max: 20_000 }),
    targetResidualKgDmHa: need.number({ min: 0, max: 20_000 }),
    dailyGrowthKgDmHa: need.number({ min: 0, max: 500 }),
    headCount: need.integer({ min: 1, max: 100_000 }),
    averageLiveweightKg: need.number({ min: 1, max: 2000 }),
    intakePctLiveweight: need.number({ min: 0.5, max: 10 }),
    startDateIso: maybe.timestamp(),
    // Without these the nitrogen limit is checked as if the herd stayed on this paddock all year.
    holdingGrasslandHectares: maybe.number({ min: 0.01, max: 1_000_000 }),
    annualGrazingDaysOnPaddock: maybe.number({ min: 0, max: 365 }),
  },
  evaluate: input => planRotationalGrazing({ ...input, paddockName: input.paddockName ?? '' }),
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

    const asked = parseAssessmentInput({ activity: need.oneOf(LIVESTOCK_DISPATCH_ACTIVITIES) }, { activity: request.get('activity') })
    if (!asked.ok)
      return assessmentRefusal(asked)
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
    const clearance = checkVeterinaryDispatchClearance(scoped.farmId, herdId, asked.input.activity)
    if (clearance.unavailable)
      return Response.json({ ok: false, clearance }, { status: 503, headers: scoped.headers })
    const treatments = listVeterinaryTreatments(scoped.farmId)
    return Response.json({ ok: true, data: { clearance, treatments } }, { headers: scoped.headers })
  },
})

/** The withdrawal periods are printed on the product and set by the vet, so none is filled in here. */
const treatmentFields = {
  herdId: need.integer({ min: 1 }),
  herdName: maybe.string(),
  productName: need.string(),
  activeSubstances: maybe.array(need.string(), { minItems: 1, maxItems: 20 }),
  activeSubstance: maybe.string(),
  isAntibiotic: maybe.boolean(),
  treatedHeadCount: need.integer({ min: 1, max: 1_000_000 }),
  treatmentDays: need.integer({ min: 1, max: 365 }),
  milkWithdrawalDays: need.number({ min: 0, max: 3650 }),
  meatWithdrawalDays: need.number({ min: 0, max: 3650 }),
  administeredAt: maybe.timestamp(),
  vetPrescriptionRef: maybe.string(),
}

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

    const body = jsonBodyOf(request)
    const parsed = parseAssessmentInput(treatmentFields, { ...body, herdId: body.herdId ?? body.herd_id })
    if (!parsed.ok)
      return assessmentRefusal(parsed)
    const { actor, farmId } = scoped
    const { herdId, ...treatment } = parsed.input
    let herdSize = 0
    try {
      const existingHerd = await db.selectFrom('herds').selectAll().where('id', '=', herdId).where('deleted_at', 'is', null).executeTakeFirst() as any
      herdSize = Number(existingHerd?.head_count)
      if (!existingHerd || Number(existingHerd.farm_id) !== farmId)
        return openFarmProblemResponse({ status: 403, code: 'herd_out_of_scope', title: 'Herd out of scope', detail: 'Specified herdId does not belong to this holding.' })
    }
    catch {
      return Response.json({ ok: false, message: 'Subject lookup unavailable.' }, { status: 503, headers: scoped.headers })
    }

    let record
    try {
      record = recordVeterinaryTreatment({
        ...treatment,
        farmId,
        herdId,
        // A treatment nobody classified counts as an antibiotic, the stricter record.
        isAntibiotic: treatment.isAntibiotic ?? true,
        totalHerdHeadCount: herdSize,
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
