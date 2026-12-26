import type { AssessmentField, AssessmentFields } from '../../Support/assessment'
import { Action } from '@stacksjs/actions'
import { db } from '@stacksjs/database'
import { rateLimit } from '@stacksjs/router'
import { EU_14_ALLERGENS } from '../../Support/agronomy/allergen-words'
import { buildEudrAndCarbonDds, EUDR_COMMODITIES, EUDR_LAND_USES } from '../../Support/agronomy/eudr-carbon'
import { buildHofladenLmivLabel, buildLotRecallManifest } from '../../Support/agronomy/hofladen-recall'
import { listHarvestLots, LOT_STAGES, LotRefusal, recordHarvestLotEvent, verifyHarvestLot } from '../../Support/agronomy/lot-traceability'
import { evaluateOrganicCertificationAudit, ORGANIC_CROP_KINDS } from '../../Support/agronomy/organic-audit'
import { evaluatePlasticsRecycling } from '../../Support/agronomy/plastics-recycling'
import { evaluateSeedPassport } from '../../Support/agronomy/seed-passport'
import { AssessmentRefusal, assessmentRefusal, bodyOrForm, defineAssessment, jsonBodyOf, maybe, need, parseAssessmentInput, publishOperations, publishRequest } from '../../Support/assessment'
import { recordsUnavailable, seeOther, wantsHtml } from '../../Support/formResponse'
import { wallTimeToIso } from '../../Support/local-time'
import { isSameOriginRequest, sameOriginRejection } from '../../Support/sameOrigin'
import { requireScopedHolding } from '../../Support/session'

export const HarvestLotListAction = new Action({
  name: 'HarvestLotListAction',
  description: 'List and verify EU EC 178/2002 seed-to-silo traceability lots for the holding',
  method: 'GET',

  async handle(request: RequestInstance) {
    await rateLimit('agronomy-lots-list', 60).per('minute')
    const scoped = await requireScopedHolding(request as unknown as { headers: Headers }, 'fmis:read')
    if (!scoped.ok)
      return scoped.response

    const lotCode = String(request.get('lot_code') ?? '').trim()
    if (lotCode)
      return Response.json({ ok: true, data: verifyHarvestLot(scoped.farmId, lotCode) }, { headers: scoped.headers })

    return Response.json({ ok: true, data: { lots: listHarvestLots(scoped.farmId) } }, { headers: scoped.headers })
  },
})

const LOT_FIELDS = {
  lotCode: need.string({ maxLength: 48 }),
  fieldId: need.integer({ min: 1 }),
  stage: need.oneOf(LOT_STAGES),
  // Left out, it is the lot's own, or for a new lot the crop on the field.
  crop: maybe.string({ maxLength: 64 }),
  variety: maybe.string({ maxLength: 64 }),
  // Which of these a stage needs is the ledger's rule; it refuses a delivery without tonnes, for example.
  tonnes: maybe.number({ min: 0 }),
  moisturePct: maybe.number({ min: 0, max: 100 }),
  siloId: maybe.string(),
  buyerRef: maybe.string(),
  evidenceRef: maybe.string(),
  occurredAt: maybe.string(),
  sources: maybe.array(need.object({ lotCode: need.string({ maxLength: 48 }), tonnes: need.number({ min: 0 }) })),
}

/** What the ledger asks of a stage beyond the fields every event has. */
const STAGE_NEEDS: Partial<Record<typeof LOT_STAGES[number], string[]>> = {
  harvest: ['tonnes'],
  silo_intake: ['siloId'],
  buyer_delivery: ['buyerRef', 'tonnes'],
  blend: ['sources'],
  harvest_review: ['evidenceRef'],
}
publishRequest('/api/agronomy/lots', LOT_FIELDS, {
  allOf: Object.entries(STAGE_NEEDS).map(([stage, required]) => ({ if: { properties: { stage: { const: stage } } }, then: { required } })),
})

export const HarvestLotRecordAction = new Action({
  name: 'HarvestLotRecordAction',
  description: 'Append a SHA-256 chained EU EC 178/2002 harvest, silo, or delivery lot event with automatic PHI verification',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()
    await rateLimit('agronomy-lots-create', 40).per('minute')
    const scoped = await requireScopedHolding(request as unknown as { headers: Headers }, 'fmis:write')
    if (!scoped.ok)
      return scoped.response

    const body = bodyOrForm(request, {
      lotCode: 'lot_code',
      fieldId: 'field_id',
      stage: 'stage',
      crop: 'crop',
      variety: 'variety',
      tonnes: 'tonnes',
      moisturePct: 'moisture_pct',
      siloId: 'silo_id',
      buyerRef: 'buyer_ref',
      evidenceRef: 'evidence_ref',
      occurredAt: 'occurred_at',
    })
    const parsed = parseAssessmentInput(LOT_FIELDS, { ...body, occurredAt: jsonBodyOf(request).occurredAt ?? body.timestampIso ?? body.occurredAt })
    if (!parsed.ok) {
      return wantsHtml(request)
        ? seeOther(`/dashboard/sustainability?farm=${scoped.farmId}&e=lot`, request)
        : assessmentRefusal(parsed, scoped.headers)
    }
    const { fieldId: requestedFieldId, occurredAt: enteredOccurred, ...lot } = parsed.input
    let verifiedFieldId = requestedFieldId
    let crop = lot.crop?.trim() ?? ''
    try {
      const ownedField = await db.selectFrom('fields').selectAll().where('id', '=', requestedFieldId).where('farm_id', '=', scoped.farmId).where('deleted_at', 'is', null).executeTakeFirst() as any
      if (!ownedField?.id) {
        if (wantsHtml(request))
          return seeOther(`/dashboard/sustainability?farm=${scoped.farmId}&e=lot`, request)
        return Response.json({ ok: false, message: 'Field not found on this holding.' }, { status: 404, headers: scoped.headers })
      }
      verifiedFieldId = Number(ownedField.id)
      crop ||= verifyHarvestLot(scoped.farmId, lot.lotCode).events[0]?.crop ?? String(ownedField.crop ?? '')
    }
    catch {
      return recordsUnavailable(request, scoped, 'Field lookup unavailable.')
    }

    if (lot.stage === 'harvest_review' && scoped.actor.apiKeyId)
      return Response.json({ ok: false, message: 'A human reviewer must sign in.' }, { status: 403, headers: scoped.headers })
    // The console's datetime-local field sends the holding's wall-clock time with no zone.
    const occurred = enteredOccurred && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?$/.test(enteredOccurred)
      ? (wallTimeToIso(enteredOccurred) ?? enteredOccurred)
      : enteredOccurred
    let event
    try {
      if (occurred && !/T.*Z$/.test(occurred))
        throw new LotRefusal('lot_time', 'Use an ISO timestamp in UTC.')
      event = recordHarvestLotEvent({
        ...lot,
        crop,
        farmId: scoped.farmId,
        fieldId: verifiedFieldId,
        reviewedBy: lot.stage === 'harvest_review' ? scoped.actor.userId : undefined,
        timestampIso: occurred,
      })
    }
    catch (error) {
      if (!(error instanceof RangeError))
        return recordsUnavailable(request, scoped, 'Lot ledger unavailable.')
      return wantsHtml(request)
        ? seeOther(`/dashboard/sustainability?farm=${scoped.farmId}&e=${error instanceof LotRefusal ? error.code : 'lot'}`, request)
        : Response.json({ ok: false, message: error.message }, { status: 422, headers: scoped.headers })
    }
    if (wantsHtml(request))
      return seeOther(`/dashboard/sustainability?farm=${scoped.farmId}&ok=lot_recorded`, request)
    return Response.json({ ok: true, data: event }, { status: 201, headers: scoped.headers })
  },
})

export const EudrCarbonAction = defineAssessment({
  name: 'EudrCarbonAction',
  description: 'Generate SHA-256 sealed EU EUDR 2023/1115 geolocation DDS and soil carbon credit estimate',
  path: '/api/agronomy/eudr-carbon',
  limit: 'agronomy-eudr-carbon',
  perMinute: 40,
  fields: {
    farmName: need.string({ maxLength: 120 }),
    carbonPriceEurPerTonne: maybe.number({ min: 0 }),
    parcels: need.array(need.object({
      parcelId: need.string({ maxLength: 80 }),
      commodity: need.oneOf(EUDR_COMMODITIES),
      areaHectares: need.number({ min: 0.0001 }),
      centroidLat: need.number({ min: -90, max: 90 }),
      centroidLon: need.number({ min: -180, max: 180 }),
      landUsePriorTo2020Dec31: need.oneOf(EUDR_LAND_USES),
      // The engine asks for these where the regulation does, and holds the parcel back without them.
      forestDegradedAfter2020: maybe.boolean(),
      polygonCoordinates: maybe.array(need.position(), { minItems: 4, maxItems: 5000 }),
      // A practice that is not named earns no credit.
      noTillAdopted: maybe.boolean(),
      coverCropAdopted: maybe.boolean(),
      strawRetained: maybe.boolean(),
    }), { minItems: 1, maxItems: 200 }),
  },
  evaluate: buildEudrAndCarbonDds,
})

export const OrganicAuditAction = defineAssessment({
  name: 'OrganicAuditAction',
  description: 'Audit EU Bio-VO 2018/848 conversion timeline, FiBL organic input compliance, and neighbor buffers',
  path: '/api/agronomy/organic-audit',
  limit: 'agronomy-organic-audit',
  fields: {
    farmName: maybe.string({ maxLength: 120 }),
    crops: need.array(need.object({
      crop: need.string({ maxLength: 80 }),
      kind: need.oneOf(ORGANIC_CROP_KINDS),
      // The engine asks for the one that decides: the sowing of an arable crop, the harvest or first use of a perennial.
      sowingDateIso: maybe.timestamp(),
      harvestDateIso: maybe.timestamp(),
    }), { minItems: 1, maxItems: 100 }),
    conversionStartIso: need.timestamp(),
    // An empty list is an answer: no input is planned.
    proposedInputSubstances: need.array(need.string()),
    conventionalNeighborBufferM: need.number({ min: 0 }),
    parallelConventionalSameCrop: need.boolean(),
    // Left out, the audit is of today.
    checkedAtIso: maybe.timestamp(),
  },
  evaluate: input => evaluateOrganicCertificationAudit({ ...input, farmName: input.farmName ?? '' }),
})

const LABEL_FIELDS = {
  productName: need.string({ maxLength: 120 }),
  producerName: need.string({ maxLength: 120 }),
  lotCode: need.string({ maxLength: 48 }),
  packedAtIso: need.timestamp(),
  shelfLifeDays: need.integer({ min: 1, max: 3650 }),
  ingredients: need.array(need.string(), { minItems: 1 }),
  // An empty list declares that the product contains none of the 14.
  allergens: need.array(need.oneOf(EU_14_ALLERGENS)),
  // Left out, the label says that its allergens were not reviewed.
  allergenReviewConfirmed: maybe.boolean(),
  reviewedIngredients: maybe.array(need.string()),
  netWeightGrams: need.number({ min: 0.1 }),
  storageTempNote: maybe.string(),
}

const RECALL_FIELDS = {
  lotCode: LABEL_FIELDS.lotCode,
  reason: need.string({ maxLength: 240 }),
  orders: need.array(need.object({
    customerId: maybe.string(),
    // Without a contact the manifest counts the customer as one who cannot be reached.
    customerName: maybe.string(),
    contact: maybe.string({ maxLength: 320 }),
    units: need.integer({ min: 1 }),
  }), { maxItems: 50_000 }),
}

/** Fields that only one of the two modes needs, for the schema both share. */
function perMode(fields: AssessmentFields): Record<string, AssessmentField<any, false>> {
  return Object.fromEntries(Object.entries(fields).map(([key, field]) => [key, { ...field, required: false as const }]))
}

export const HofladenRecallAction = defineAssessment({
  name: 'HofladenRecallAction',
  description: 'Build LMIV (EU 1169/2011) 14-allergen product label and 1-click SHA-256 lot recall manifest',
  path: '/api/agronomy/hofladen-recall',
  limit: 'agronomy-hofladen-recall',
  fields: {
    ...perMode(LABEL_FIELDS),
    ...perMode(RECALL_FIELDS),
    mode: need.oneOf(['label', 'recall']),
  },
  evaluate: ({ mode }, request) => {
    if (mode === 'label') {
      const label = parseAssessmentInput(LABEL_FIELDS, jsonBodyOf(request))
      return label.ok ? buildHofladenLmivLabel(label.input) : assessmentRefusal(label)
    }
    const recall = parseAssessmentInput(RECALL_FIELDS, jsonBodyOf(request))
    if (!recall.ok)
      return assessmentRefusal(recall)
    try {
      return buildLotRecallManifest(recall.input)
    }
    catch (error) {
      throw error instanceof RangeError ? new AssessmentRefusal(error.message) : error
    }
  },
})
// Each mode needs its own fields, which the one list above cannot say.
publishOperations('/api/agronomy/hofladen-recall', 'mode', { label: LABEL_FIELDS, recall: RECALL_FIELDS }, { keyRequired: true })

export const SeedPassportAction = defineAssessment({
  name: 'SeedPassportAction',
  description: 'Validate EU Reg. 2016/2031 Plant Passport (Part A-D), Nachbau rules, and Pure Live Seed rate',
  path: '/api/agronomy/seed-passport',
  limit: 'agronomy-seed-passport',
  fields: {
    botanicalName: need.string(),
    memberStateRegistration: need.string(),
    traceabilityLotCode: need.string(),
    originCountryIso2: need.string(),
    seedCategory: need.oneOf(['z_saatgut', 'basis_saatgut', 'nachbau_farm_saved']),
    germinationPct: need.number({ min: 0.1, max: 100 }),
    purityPct: need.number({ min: 0.1, max: 100 }),
    nominalTkwGrams: need.number({ min: 0.01 }),
    measuredTkwGrams: need.number({ min: 0.01 }),
    targetPlantsPerM2: need.number({ min: 0.1 }),
    // An empty list says the inspection found nothing; leaving it out says nobody looked.
    quarantinePestFlags: need.array(need.string()),
    stvNachbauDeclared: maybe.boolean(),
  },
  evaluate: evaluateSeedPassport,
})

export const PlasticsRecyclingAction = defineAssessment({
  name: 'PlasticsRecyclingAction',
  description: 'Track agricultural LDPE/ERDE recycling eligibility, EN 17033 mulch compliance, and microplastic risk',
  path: '/api/agronomy/plastics-recycling',
  limit: 'agronomy-plastics',
  fields: {
    silageFilmKg: need.number({ min: 0 }),
    baleNetWrapKg: need.number({ min: 0 }),
    mulchFilmKg: need.number({ min: 0 }),
    mulchCertifiedEn17033: need.boolean(),
    filmFieldExposureMonths: need.number({ min: 0 }),
    broomCleanSorted: need.boolean(),
  },
  evaluate: evaluatePlasticsRecycling,
})
