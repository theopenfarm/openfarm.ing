import { db } from '@stacksjs/database'
import { Action } from '@stacksjs/actions'
import { rateLimit } from '@stacksjs/router'
import { buildAgriculturalDamageClaim, DAMAGE_CAUSES } from '../../Support/agronomy/damage-claim'
import { BRIEFING_CROPS, buildGroundedFarmBriefing } from '../../Support/agronomy/farm-copilot'
import { listHarvestLots, LOT_STAGES, recordHarvestLotEvent, verifyHarvestLot } from '../../Support/agronomy/lot-traceability'
import { checkFieldEntryClearance, FIELD_ENTRY_ACTIVITIES, listFieldSprayLockouts, LOCKOUT_LIMITS, recordFieldSprayLockout, voidFieldSprayLockout } from '../../Support/agronomy/phi-rei-lockout'
import { evaluateSoilLabReport, SOIL_TEXTURES } from '../../Support/agronomy/soil-lab'
import { evaluateSpectralPass } from '../../Support/agronomy/spectral-indices'
import { AssessmentRefusal, assessmentRefusal, bodyOrForm, defineAssessment, jsonBodyOf, maybe, need, parseAssessmentInput } from '../../Support/assessment'
import { seeOther, wantsHtml } from '../../Support/formResponse'
import { holdingId } from '../../Support/farmer-ownership'
import { evaluateLivestockThermalWelfare, HERD_TEMPERAMENTS, LIVESTOCK_SPECIES, SOLAR_LOADS } from '../../Support/herding/thermal-welfare'
import { defineLedgerVoid } from '../../Support/ledger-void-action'
import { isSameOriginRequest, sameOriginRejection } from '../../Support/sameOrigin'
import { recordHoldingAudit } from '../../Support/security/holding-audit'
import { requireScopedHolding } from '../../Support/session'
import { enteredTime, wallTimeToIso } from '../../Support/local-time'

export const SoilLabAction = defineAssessment({
  name: 'SoilLabAction',
  description: 'Evaluate VDLUFA soil classes (A-E), CaO variable-rate liming, and DüV P/K/Mg recommendations',
  path: '/api/agronomy/soil-lab',
  limit: 'agronomy-soil-lab',
  fields: {
    fieldName: maybe.string({ maxLength: 120 }),
    soilTexture: need.oneOf(SOIL_TEXTURES),
    ph: need.number({ min: 3, max: 10 }),
    p2o5MgPer100g: need.number({ min: 0 }),
    k2oMgPer100g: need.number({ min: 0 }),
    mgMgPer100g: need.number({ min: 0 }),
    humusPct: maybe.number({ min: 0, max: 100 }),
    // Left out, the engine gives the class and no dose.
    expectedRemovalP2o5KgHa: maybe.number({ min: 0 }),
    expectedRemovalK2oKgHa: maybe.number({ min: 0 }),
  },
  evaluate: evaluateSoilLabReport,
})

/** Surface reflectance; raw sensor counts are refused, because EVI and SAVI are not defined on them. */
const REFLECTANCE = { min: 0, max: 1.5 }

export const SpectralPassAction = defineAssessment({
  name: 'SpectralPassAction',
  description: 'Compute NDVI/NDRE/NDWI/EVI/SAVI indices and rank urgent drone scouting targets',
  path: '/api/agronomy/spectral',
  limit: 'agronomy-spectral',
  fields: {
    zones: need.array(need.object({
      zoneId: need.string({ maxLength: 80 }),
      fieldName: need.string({ maxLength: 120 }),
      areaHectares: need.number({ min: 0 }),
      red: need.number(REFLECTANCE),
      redEdge: need.number(REFLECTANCE),
      nir: need.number(REFLECTANCE),
      // Bands the engine reports as not measured: no EVI without blue, no NDWI without SWIR.
      blue: maybe.number(REFLECTANCE),
      green: maybe.number(REFLECTANCE),
      swir: maybe.number(REFLECTANCE),
      previousNdvi: maybe.number({ min: -1, max: 1 }),
    }), { minItems: 1, maxItems: 250 }),
  },
  evaluate: ({ zones }) => evaluateSpectralPass(zones),
})

export const DamageClaimAction = defineAssessment({
  name: 'DamageClaimAction',
  description: 'Build SHA-256 sealed Wildschaden (BJagdG §29/§34) or hail loss-adjustment claim dossier',
  path: '/api/agronomy/damage-claim',
  limit: 'agronomy-damage-claim',
  perMinute: 40,
  // A claim states the farm's own loss: every figure comes from the request.
  fields: {
    farmName: need.string({ maxLength: 120 }),
    fieldName: need.string({ maxLength: 120 }),
    crop: need.string({ maxLength: 80 }),
    cause: need.oneOf(DAMAGE_CAUSES),
    discoveredAtIso: need.timestamp(),
    expectedYieldTonnesHa: need.number({ min: 0 }),
    marketPriceEurPerTonne: need.number({ min: 0 }),
    // The engine asks for it once an area is lost outright.
    savedHarvestCostEurPerHa: maybe.number({ min: 0 }),
    polygons: need.array(need.object({
      label: maybe.string(),
      areaHectares: need.number({ min: 0 }),
      severityPct: need.number({ min: 0, max: 100 }),
      evidencePhotoSha256: maybe.string(),
    }), { minItems: 1, maxItems: 200 }),
    municipalityOrInsurer: maybe.string(),
  },
  evaluate: (input) => {
    try {
      return buildAgriculturalDamageClaim(input)
    }
    catch (error) {
      throw error instanceof RangeError ? new AssessmentRefusal(error.message) : error
    }
  },
})

export const ThermalWelfareAction = defineAssessment({
  name: 'ThermalWelfareAction',
  description: 'Evaluate livestock Temperature-Humidity Index (THI) heat stress and wind chill for herding',
  path: '/api/herding/thermal-welfare',
  limit: 'herding-thermal-welfare',
  fields: {
    species: need.oneOf(LIVESTOCK_SPECIES),
    ambientTempC: need.number({ min: -60, max: 60 }),
    relativeHumidityPct: need.number({ min: 0, max: 100 }),
    windSpeedMs: need.number({ min: 0, max: 100 }),
    solarLoad: need.oneOf(SOLAR_LOADS),
    headCount: maybe.integer({ min: 1 }),
    // Left out, the move is a routine one, which the heat and cold limits stop.
    emergencyMove: maybe.boolean(),
    // Left out, the limit of a shy mob applies.
    temperament: maybe.oneOf(HERD_TEMPERAMENTS),
  },
  evaluate: evaluateLivestockThermalWelfare,
})

/** Every reading is optional: the briefing says of each part it could not assess that it was not assessed. */
const BRIEFING_FIELDS = {
  question: maybe.string({ maxLength: 2000 }),
  ambientTempC: maybe.number({ min: -60, max: 60 }),
  relativeHumidityPct: maybe.number({ min: 0, max: 100 }),
  gustSpeedMs: maybe.number({ min: 0 }),
  rainMmH: maybe.number({ min: 0 }),
  visibilityM: maybe.number({ min: 0 }),
  dewPointC: maybe.number({ min: -80, max: 60 }),
  inversionPresent: maybe.boolean(),
  windSpeedMs: maybe.number({ min: 0 }),
  crop: maybe.oneOf(BRIEFING_CROPS),
  bbchStage: maybe.integer({ min: 0, max: 99 }),
  rainfall48hMm: maybe.number({ min: 0 }),
  leafWetnessHours48h: maybe.number({ min: 0, max: 48 }),
  tMinC: maybe.number({ min: -60, max: 60 }),
  tMaxC: maybe.number({ min: -60, max: 60 }),
  effectiveRainfallMm7d: maybe.number({ min: 0 }),
  soilAvailableWaterCapacityMm: maybe.number({ min: 1, max: 1000 }),
  currentSoilWaterPercentNfk: maybe.number({ min: 0, max: 100 }),
  slurryH2sPpm: maybe.number({ min: 0 }),
  slurryO2Pct: maybe.number({ min: 0, max: 100 }),
}

export const GroundedBriefingAction = new Action({
  name: 'GroundedBriefingAction',
  description: 'Compose a zero-hallucination cited farm morning briefing from verified safety and agronomy engines',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()
    await rateLimit('agronomy-briefing', 60).per('minute')
    const scoped = await requireScopedHolding(request as unknown as { headers: Headers }, 'fmis:read')
    if (!scoped.ok)
      return scoped.response

    const body = jsonBodyOf(request)
    const parsed = parseAssessmentInput(BRIEFING_FIELDS, body)
    if (!parsed.ok)
      return assessmentRefusal(parsed, scoped.headers)

    // The briefing covers the field asked about, and only one on this holding.
    let fieldId: number | undefined
    if (body.fieldId !== undefined && body.fieldId !== null && String(body.fieldId).trim() !== '') {
      const requested = holdingId(body.fieldId)
      const field = requested
        ? await db.selectFrom('fields').select('id').where('id', '=', requested).where('farm_id', '=', scoped.farmId).where('deleted_at', 'is', null).executeTakeFirst()
        : undefined
      if (!field)
        return Response.json({ ok: false, error: 'No such field on this holding.' }, { status: 404, headers: scoped.headers })
      fieldId = requested!
    }

    // The sun's strength, and so the crop's thirst, follows from the day and
    // the latitude: the field's own, or any mapped field's of the holding.
    const mapped = await db.selectFrom('fields').select(['id', 'latitude']).where('farm_id', '=', scoped.farmId).where('deleted_at', 'is', null).where('latitude', 'is not', null).orderBy('id', 'asc').execute()
    const latitude = (mapped.find(field => Number(field.id) === fieldId) ?? mapped[0])?.latitude

    const data = buildGroundedFarmBriefing({
      ...parsed.input,
      dateIso: new Date().toISOString(),
      latitude: latitude === undefined || latitude === null ? undefined : Number(latitude),
      farmId: scoped.farmId,
      farmName: String(scoped.farmName ?? 'Open Farming Holding'),
      fieldId,
    })
    return Response.json({ ok: true, data }, { headers: scoped.headers })
  },
})

const CLEARANCE_FIELDS = {
  field_id: need.integer({ min: 1 }),
  // Scouting, grazing and harvest clear at different times, so the answer is for the one asked about.
  activity: need.oneOf(FIELD_ENTRY_ACTIVITIES),
}

export const PhiReiClearanceCheckAction = new Action({
  name: 'PhiReiClearanceCheckAction',
  description: 'List active PHI/REI spray lockouts and check field entry/grazing/harvest clearance',
  method: 'GET',

  async handle(request: RequestInstance) {
    await rateLimit('agronomy-phi-rei-get', 60).per('minute')
    const scoped = await requireScopedHolding(request as unknown as { headers: Headers }, 'fmis:read')
    if (!scoped.ok)
      return scoped.response

    const parsed = parseAssessmentInput(CLEARANCE_FIELDS, { field_id: request.get('field_id'), activity: request.get('activity') })
    if (!parsed.ok)
      return assessmentRefusal(parsed, scoped.headers)
    const { field_id: fieldId, activity } = parsed.input
    try {
      const existingField = await db.selectFrom('fields').selectAll().where('id', '=', fieldId).where('deleted_at', 'is', null).executeTakeFirst() as any
      if (!existingField || Number(existingField.farm_id) !== scoped.farmId) {
        return Response.json({ ok: false, message: 'Specified field_id does not belong to this holding.' }, { status: 403, headers: scoped.headers })
      }
    }
    catch {
      return Response.json({ ok: false, message: 'Subject lookup unavailable.' }, { status: 503, headers: scoped.headers })
    }
    const clearance = checkFieldEntryClearance(scoped.farmId, fieldId, activity)
    if (clearance.unavailable)
      return Response.json({ ok: false, clearance }, { status: 503, headers: scoped.headers })
    const lockouts = listFieldSprayLockouts(scoped.farmId)
    return Response.json({ ok: true, data: { clearance, lockouts } }, { headers: scoped.headers })
  },
})

const LOCKOUT_FIELDS = {
  fieldId: need.integer({ min: 1 }),
  fieldName: maybe.string({ maxLength: 120 }),
  productName: need.string({ maxLength: 120 }),
  activeIngredient: maybe.string({ maxLength: 120 }),
  // The intervals come from the product label. None is assumed: a default
  // shorter than the label's would clear a field too early.
  reiHours: need.number({ min: 0, max: LOCKOUT_LIMITS.reiHours }),
  grazingBanDays: need.number({ min: 0, max: LOCKOUT_LIMITS.days }),
  phiDays: need.number({ min: 0, max: LOCKOUT_LIMITS.days }),
  // Left out, the intervals run from now, which is never too early.
  sprayedAt: maybe.timestamp(),
}

export const PhiReiLockoutVoidAction = defineLedgerVoid({
  name: 'PhiReiLockoutVoidAction',
  description: 'Void a spray lockout entered by mistake; it stays on record',
  limit: 'agronomy-phi-rei-void',
  page: '/dashboard/sustainability',
  ok: 'lockout_voided',
  error: 'lockout_void',
  auditAction: 'agronomy.phi_rei_lockout_voided',
  void: voidFieldSprayLockout,
  // The spray journal cites it as evidence of an applied map.
  async refuse(farmId, id) {
    const cited = await db.selectFrom('confirmed_applications').select(['id']).where('farm_id', '=', farmId).where('lockout_id', '=', id).executeTakeFirst()
    return cited ? 'The spray journal cites this lockout, so it cannot be voided.' : null
  },
})

export const PhiReiLockoutCreateAction = new Action({
  name: 'PhiReiLockoutCreateAction',
  description: 'Record a statutory spray REI/PHI/grazing lockout on a parcel',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()
    await rateLimit('agronomy-phi-rei-create', 40).per('minute')
    const scoped = await requireScopedHolding(request as unknown as { headers: Headers }, 'fmis:write')
    if (!scoped.ok)
      return scoped.response

    const { actor, farmId } = scoped
    const entered = bodyOrForm(request, {
      fieldId: 'field_id',
      fieldName: 'field_name',
      productName: 'product_name',
      activeIngredient: 'active_ingredient',
      reiHours: 'rei_hours',
      grazingBanDays: 'grazing_ban_days',
      phiDays: 'phi_days',
      sprayedAt: 'sprayed_at',
    })
    const parsed = parseAssessmentInput(LOCKOUT_FIELDS, { ...entered, sprayedAt: enteredTime(entered.sprayedAt) })
    if (!parsed.ok) {
      return wantsHtml(request)
        ? seeOther(`/dashboard/sustainability?farm=${farmId}&e=lockout`, request)
        : assessmentRefusal(parsed, scoped.headers)
    }
    const { fieldId } = parsed.input
    let fieldName: string | undefined
    try {
      const existingField = await db.selectFrom('fields').selectAll().where('id', '=', fieldId).where('deleted_at', 'is', null).executeTakeFirst() as any
      if (!existingField || Number(existingField.farm_id) !== farmId) {
        if (wantsHtml(request))
          return seeOther(`/dashboard/sustainability?farm=${farmId}&e=lockout`, request)
        return Response.json({ ok: false, message: 'Specified fieldId does not belong to this holding.' }, { status: 403, headers: scoped.headers })
      }
      fieldName = existingField.name || undefined
    }
    catch {
      return Response.json({ ok: false, message: 'Subject lookup unavailable.' }, { status: 503, headers: scoped.headers })
    }

    let record
    try {
      record = recordFieldSprayLockout({ ...parsed.input, fieldName: parsed.input.fieldName ?? fieldName, farmId })
    }
    catch (error) {
      const invalid = error instanceof RangeError
      if (invalid && wantsHtml(request))
        return seeOther(`/dashboard/sustainability?farm=${farmId}&e=lockout`, request)
      return Response.json({ ok: false, message: invalid ? error.message : 'Treatment ledger unavailable.' }, { status: invalid ? 422 : 503, headers: scoped.headers })
    }
    recordHoldingAudit(farmId, {
      actor: actor.email ?? `key:${actor.apiKeyId ?? 'api'}`,
      action: 'agronomy.phi_rei_lockout',
      target: `field:${record.fieldId}`,
      metadata: { productName: record.productName, phiDays: record.phiDays, reiHours: record.reiHours },
    })
    if (wantsHtml(request))
      return seeOther(`/dashboard/sustainability?farm=${farmId}&ok=lockout_recorded`, request)
    return Response.json({ ok: true, data: record }, { status: 201, headers: scoped.headers })
  },
})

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
  crop: need.string({ maxLength: 64 }),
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
    try {
      const ownedField = await db.selectFrom('fields').selectAll().where('id', '=', requestedFieldId).where('farm_id', '=', scoped.farmId).where('deleted_at', 'is', null).executeTakeFirst() as any
      if (!ownedField?.id) {
        if (wantsHtml(request))
          return seeOther(`/dashboard/sustainability?farm=${scoped.farmId}&e=lot`, request)
        return Response.json({ ok: false, message: 'Field not found on this holding.' }, { status: 404, headers: scoped.headers })
      }
      verifiedFieldId = Number(ownedField.id)
    }
    catch {
      return Response.json({ ok: false, message: 'Field lookup unavailable.' }, { status: 503, headers: scoped.headers })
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
        throw new RangeError('Use an ISO timestamp in UTC.')
      event = recordHarvestLotEvent({
        ...lot,
        farmId: scoped.farmId,
        fieldId: verifiedFieldId,
        reviewedBy: lot.stage === 'harvest_review' ? scoped.actor.userId : undefined,
        timestampIso: occurred,
      })
    }
    catch (error) {
      const invalid = error instanceof RangeError
      return Response.json({ ok: false, message: invalid ? error.message : 'Lot ledger unavailable.' }, { status: invalid ? 422 : 503, headers: scoped.headers })
    }
    if (wantsHtml(request))
      return seeOther(`/dashboard/sustainability?farm=${scoped.farmId}&ok=lot_recorded`, request)
    return Response.json({ ok: true, data: event }, { status: 201, headers: scoped.headers })
  },
})

export default SoilLabAction
