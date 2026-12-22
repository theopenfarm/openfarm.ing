import { db } from '@stacksjs/database'
import { Action } from '@stacksjs/actions'
import { rateLimit } from '@stacksjs/router'
import { assessmentRefusal, bodyOrForm, defineAssessment, maybe, need, parseAssessmentInput } from '../../Support/assessment'
import { holdingId } from '../../Support/farmer-ownership'
import { seeOther, wantsHtml } from '../../Support/formResponse'
import { planRotationalGrazing } from '../../Support/herding/grazing-planner'
import { checkVeterinaryDispatchClearance, LIVESTOCK_DISPATCH_ACTIVITIES, listVeterinaryTreatments, recordVeterinaryTreatment, voidVeterinaryTreatment, WITHDRAWAL_DAYS_MAX } from '../../Support/herding/veterinary-withdrawal'
import { defineLedgerVoid } from '../../Support/ledger-void-action'
import { enteredTime } from '../../Support/local-time'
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
  milkWithdrawalDays: need.number({ min: 0, max: WITHDRAWAL_DAYS_MAX }),
  meatWithdrawalDays: need.number({ min: 0, max: WITHDRAWAL_DAYS_MAX }),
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

    const { actor, farmId } = scoped
    const back = (answer: string) => seeOther(`/dashboard/herding?farm=${farmId}&${answer}`, request)
    const entered = bodyOrForm(request, {
      herdId: 'herd_id',
      productName: 'product_name',
      activeSubstance: 'active_substance',
      isAntibiotic: 'is_antibiotic',
      treatedHeadCount: 'treated_head_count',
      treatmentDays: 'treatment_days',
      milkWithdrawalDays: 'milk_withdrawal_days',
      meatWithdrawalDays: 'meat_withdrawal_days',
      administeredAt: 'administered_at',
      vetPrescriptionRef: 'vet_prescription_ref',
    })
    const parsed = parseAssessmentInput(treatmentFields, { ...entered, administeredAt: enteredTime(entered.administeredAt) })
    if (!parsed.ok)
      return wantsHtml(request) ? back('e=treatment') : assessmentRefusal(parsed)
    const { herdId, ...treatment } = parsed.input
    let herdSize = 0
    let herdName: string | undefined
    try {
      const existingHerd = await db.selectFrom('herds').selectAll().where('id', '=', herdId).where('deleted_at', 'is', null).executeTakeFirst() as any
      herdSize = Number(existingHerd?.head_count)
      herdName = existingHerd?.name || undefined
      if (!existingHerd || Number(existingHerd.farm_id) !== farmId)
        return wantsHtml(request) ? back('e=treatment') : openFarmProblemResponse({ status: 403, code: 'herd_out_of_scope', title: 'Herd out of scope', detail: 'Specified herdId does not belong to this holding.' })
    }
    catch {
      return Response.json({ ok: false, message: 'Subject lookup unavailable.' }, { status: 503, headers: scoped.headers })
    }

    let record
    try {
      record = recordVeterinaryTreatment({
        ...treatment,
        herdName: treatment.herdName ?? herdName,
        farmId,
        herdId,
        // A treatment nobody classified counts as an antibiotic, the stricter record.
        isAntibiotic: treatment.isAntibiotic ?? true,
        totalHerdHeadCount: herdSize,
      })
    }
    catch (error) {
      const invalid = error instanceof RangeError
      if (invalid && wantsHtml(request))
        return back('e=treatment')
      return Response.json({ ok: false, message: invalid ? error.message : 'Treatment ledger unavailable.' }, { status: invalid ? 422 : 503, headers: scoped.headers })
    }
    recordHoldingAudit(farmId, {
      actor: actor.email ?? `key:${actor.apiKeyId ?? 'api'}`,
      action: 'livestock.tamg_treatment_recorded',
      target: `herd:${record.herdId}`,
      metadata: { productName: record.productName, milkWithdrawalDays: record.milkWithdrawalDays, meatWithdrawalDays: record.meatWithdrawalDays },
    })
    if (wantsHtml(request))
      return back('ok=treatment_recorded')
    return Response.json({ ok: true, data: record }, { status: 201, headers: scoped.headers })
  },
})

export const VeterinaryTreatmentVoidAction = defineLedgerVoid({
  name: 'VeterinaryTreatmentVoidAction',
  description: 'Void a veterinary treatment entered by mistake; it stays on record',
  limit: 'herding-vet-void',
  page: '/dashboard/herding',
  ok: 'treatment_voided',
  error: 'treatment_void',
  auditAction: 'livestock.tamg_treatment_voided',
  void: voidVeterinaryTreatment,
})

export default GrazingPlanAction
