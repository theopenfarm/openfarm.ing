import type { AssessmentField } from '../../Support/assessment'
import type { SensitiveFeatureGeometry } from '../../Support/geospatial/buffer-zones'
import { Action } from '@stacksjs/actions'
import { db } from '@stacksjs/database'
import { rateLimit } from '@stacksjs/router'
import { BEE_HAZARD_CLASSES, evaluateBeeProtectionB1B4, PYRETHROID_MIX_NOTES } from '../../Support/agronomy/bee-protection-b1b4'
import { evaluateCopperFungicideCap } from '../../Support/agronomy/copper-fungicide-cap'
import { DISEASE_MODEL_CROPS, evaluateCropDiseaseRisk } from '../../Support/agronomy/disease-models'
import { evaluateMycotoxinGuard } from '../../Support/agronomy/mycotoxin-guard'
import { checkFieldEntryClearance, FIELD_ENTRY_ACTIVITIES, listFieldSprayLockouts, LOCKOUT_LIMITS, recordFieldSprayLockout, voidFieldSprayLockout } from '../../Support/agronomy/phi-rei-lockout'
import { evaluateHerbicideResistanceRisk, HRAC_GROUPS } from '../../Support/agronomy/resistance-guard'
import { evaluateSeedPotatoVirus } from '../../Support/agronomy/seed-potato-virus'
import { evaluateSprayerWashpadPhytobac } from '../../Support/agronomy/sprayer-washpad-phytobac'
import { CHEMICAL_FAMILIES, DRIFT_REDUCTION_CLASSES, evaluateTankMixPlan, FORMULATIONS, RATE_UNITS } from '../../Support/agronomy/tank-mix'
import { evaluateThermalInversionSpray } from '../../Support/agronomy/thermal-inversion-spray'
import { evaluateWeedThreshold } from '../../Support/agronomy/weed-threshold'
import { assessmentRefusal, bodyOrForm, defineAssessment, maybe, need, parseAssessmentInput } from '../../Support/assessment'
import { recordsUnavailable, seeOther, wantsHtml } from '../../Support/formResponse'
import { evaluateDriftBufferZones, isSensitiveFeatureGeometry, SENSITIVE_FEATURE_KINDS } from '../../Support/geospatial/buffer-zones'
import { defineLedgerVoid } from '../../Support/ledger-void-action'
import { enteredTime } from '../../Support/local-time'
import { isSameOriginRequest, sameOriginRejection } from '../../Support/sameOrigin'
import { recordHoldingAudit } from '../../Support/security/holding-audit'
import { requireScopedHolding } from '../../Support/session'

const seasonYear = () => need.integer({ min: 1990, max: 2100 })

export const ResistanceCheckAction = defineAssessment({
  name: 'ResistanceCheckAction',
  description: 'Evaluate HRAC herbicide Mode-of-Action resistance rotation risk for a parcel',
  path: '/api/agronomy/resistance-check',
  limit: 'agronomy-resistance',
  fields: {
    parcelName: maybe.string({ maxLength: 120 }),
    proposedHracGroup: need.oneOf(HRAC_GROUPS),
    targetWeed: need.string(),
    seasonYear: seasonYear(),
    // An empty list means nothing is on record, and the risk is then not assessed.
    history: need.array(need.object({
      seasonYear: seasonYear(),
      hracGroup: need.oneOf(HRAC_GROUPS),
      productName: maybe.string(),
      targetWeed: maybe.string(),
    })),
  },
  evaluate: input => evaluateHerbicideResistanceRisk({
    ...input,
    parcelName: input.parcelName ?? 'this parcel',
    proposedHracGroup: String(input.proposedHracGroup),
    history: input.history.map(entry => ({ ...entry, hracGroup: String(entry.hracGroup) })),
  }),
})

const geometry: AssessmentField<SensitiveFeatureGeometry, false> = {
  kind: 'object',
  required: false,
  schema: {
    type: 'object',
    description: 'GeoJSON Point, LineString or Polygon',
    properties: { type: { type: 'string', enum: ['Point', 'LineString', 'Polygon'] }, coordinates: { type: 'array', items: {} } },
    required: ['type', 'coordinates'],
  },
  parse: raw => isSensitiveFeatureGeometry(raw) ? raw : { invalid: 'a GeoJSON Point, LineString or Polygon' },
}

export const BufferCheckAction = defineAssessment({
  name: 'BufferCheckAction',
  description: 'Measure the distance from a field to waterways, organic neighbours, homes and reserves against their spray buffers',
  path: '/api/agronomy/buffer-check',
  limit: 'agronomy-buffer',
  fields: {
    parcelVertices: need.array(need.position(), { minItems: 3, maxItems: 500 }),
    // An empty list is answered as not assessed: it does not show that nothing is there.
    sensitiveFeatures: need.array(need.object({
      id: maybe.string(),
      label: maybe.string(),
      kind: need.oneOf(SENSITIVE_FEATURE_KINDS),
      coordinates: maybe.position(),
      geometry,
    }), { maxItems: 100 }),
  },
  evaluate: input => evaluateDriftBufferZones(input.parcelVertices, input.sensitiveFeatures),
})

export const DiseaseRiskAction = defineAssessment({
  name: 'DiseaseRiskAction',
  description: 'Evaluate weather-driven Septoria, Fusarium, Phytophthora, and Rapsglanzkaefer pressure',
  path: '/api/agronomy/disease-risk',
  limit: 'agronomy-disease-risk',
  fields: {
    crop: need.oneOf(DISEASE_MODEL_CROPS),
    bbchStage: need.integer({ min: 0, max: 99 }),
    avgTempC: need.number({ min: -40, max: 60 }),
    relativeHumidityPercent: need.number({ min: 0, max: 100 }),
    rainfall48hMm: need.number({ min: 0 }),
    leafWetnessHours48h: need.number({ min: 0, max: 48 }),
  },
  evaluate: evaluateCropDiseaseRisk,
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
      return recordsUnavailable(request, scoped, 'Subject lookup unavailable.')
    }

    let record
    try {
      record = recordFieldSprayLockout({ ...parsed.input, fieldName: parsed.input.fieldName ?? fieldName, farmId })
    }
    catch (error) {
      const invalid = error instanceof RangeError
      if (invalid && wantsHtml(request))
        return seeOther(`/dashboard/sustainability?farm=${farmId}&e=lockout`, request)
      return invalid
        ? Response.json({ ok: false, message: error.message }, { status: 422, headers: scoped.headers })
        : recordsUnavailable(request, scoped, 'Treatment ledger unavailable.')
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

export const TankMixAction = defineAssessment({
  name: 'TankMixAction',
  description: 'Verify chemical tank-mix compatibility, WALES order, water conditioning, and JKI anti-drift nozzles',
  path: '/api/agronomy/tank-mix',
  limit: 'agronomy-tank-mix',
  fields: {
    waterVolumeLHa: need.number({ min: 1, max: 5000 }),
    waterPh: need.number({ min: 0, max: 14 }),
    waterHardnessDh: need.number({ min: 0, max: 200 }),
    requiredDriftReductionPct: need.oneOf(DRIFT_REDUCTION_CLASSES),
    components: need.array(need.object({
      productName: need.string({ maxLength: 120 }),
      formulation: need.oneOf(FORMULATIONS),
      chemicalFamily: need.oneOf(CHEMICAL_FAMILIES),
      ratePerHa: need.number({ min: 0 }),
      unit: need.oneOf(RATE_UNITS),
    }), { minItems: 1, maxItems: 64 }),
    // Without the note a pyrethroid and azole mix is rated B1.
    pyrethroidMixNote: maybe.oneOf(PYRETHROID_MIX_NOTES),
  },
  evaluate: evaluateTankMixPlan,
})

export const MycotoxinGuardAction = defineAssessment({
  name: 'MycotoxinGuardAction',
  description: 'Audit grain DON/ZEA/OTA and ergot sclerotia against EU Reg. 2023/915 and pre-harvest Fusarium risk',
  path: '/api/agronomy/mycotoxin',
  limit: 'agronomy-mycotoxin',
  fields: {
    commodity: need.oneOf(['milling_wheat', 'durum_wheat', 'oats', 'durum_oats', 'maize', 'rye']),
    precedingCropIsMaize: need.boolean(),
    noTillResidueOnSurface: need.boolean(),
    floweringRainfallMm: need.number({ min: 0 }),
    // Without a lab value the engine holds the lot instead of clearing it.
    measuredDonUgPerKg: maybe.number({ min: 0 }),
    measuredZeaUgPerKg: maybe.number({ min: 0 }),
    measuredOtaUgPerKg: maybe.number({ min: 0 }),
    ergotSclerotiaGramsPerKg: maybe.number({ min: 0 }),
  },
  evaluate: evaluateMycotoxinGuard,
})

export const WeedThresholdAction = defineAssessment({
  name: 'WeedThresholdAction',
  description: 'Compute Cousens hyperbolic IPM weed-damage threshold and mechanical vs. spot-spray strategy',
  path: '/api/agronomy/weed-threshold',
  limit: 'agronomy-weed-threshold',
  fields: {
    species: need.oneOf(['blackgrass_alopecurus', 'cleavers_galium', 'chamomile', 'wild_oat']),
    weedDensityPlantsPerM2: need.number({ min: 0 }),
    cropYieldPotentialTonnesPerHa: need.number({ min: 0 }),
    grainPriceEurPerTonne: need.number({ min: 0 }),
    cropBbchStage: need.number({ min: 0, max: 99 }),
    herbicideResistanceSuspected: need.boolean(),
    broadcastCostEurPerHa: need.number({ min: 0 }),
    mechanicalHoeCostEurPerHa: need.number({ min: 0 }),
    spotSprayCoveragePct: need.number({ min: 0, max: 100 }),
  },
  evaluate: evaluateWeedThreshold,
})

export const SeedPotatoVirusAction = defineAssessment({
  name: 'SeedPotatoVirusAction',
  description: 'Evaluate Myzus persicae aphid vector pressure, PVY isolation distance, and SaatkartoffelV haulm-kill trigger',
  path: '/api/agronomy/seed-potato',
  limit: 'agronomy-seed-potato',
  fields: {
    parcelName: maybe.string(),
    category: need.oneOf(['S', 'SE', 'E', 'A']),
    myzusPersicaePerYellowTrap: need.number({ min: 0 }),
    cumulativeVectorIndex: need.number({ min: 0 }),
    isolationDistanceToWareMeters: need.number({ min: 0 }),
    daysUntilHaulmKillDeadline: need.number(),
    roguingCompleted: need.boolean(),
  },
  evaluate: ({ parcelName = '', ...input }) => evaluateSeedPotatoVirus({ parcelName, ...input }),
})

export const ThermalInversionSprayAction = defineAssessment({
  name: 'ThermalInversionSprayAction',
  description: 'Detect nocturnal/dawn radiation temperature inversions (T_10m - T_2m) and wet-bulb Delta-T spray drift lockouts',
  path: '/api/agronomy/thermal-inversion',
  limit: 'agronomy-thermal-inversion',
  fields: {
    parcelName: maybe.string(),
    tempAt2mC: need.number({ min: -60, max: 60 }),
    tempAt10mC: need.number({ min: -60, max: 60 }),
    relativeHumidityPct: need.number({ min: 0, max: 100 }),
    windSpeedMs: need.number({ min: 0, max: 100 }),
    dropletSpectrum: need.oneOf(['fine', 'medium', 'coarse', 'ultra_coarse']),
  },
  evaluate: ({ parcelName = '', ...input }) => evaluateThermalInversionSpray({ parcelName, ...input }),
})

export const BeeProtectionAction = defineAssessment({
  name: 'BeeProtectionAction',
  description: 'Enforce German Bienenschutzverordnung (B1-B4) pollinator rules and tank-mix ratings (insecticide mixes, pyrethroid + azole by NB6623/NB6612/NB6613)',
  path: '/api/agronomy/bee-protection',
  limit: 'agronomy-bee-protection',
  fields: {
    parcelName: maybe.string(),
    productBeeClass: need.oneOf(BEE_HAZARD_CLASSES),
    cropFlowering: need.boolean(),
    floweringWeedsPresent: need.boolean(),
    aphidHoneydewPresent: need.boolean(),
    applicationHourLocal24: need.number({ min: 0, max: 23.99 }),
    // Without either of these the engine keeps an evening B2 pass closed.
    sunsetHourLocal24: maybe.number({ min: 0, max: 23.99 }),
    isAfterEveningBeeFlight: maybe.boolean(),
    tankMixContainsPyrethroid: need.boolean(),
    tankMixContainsAzoleFungicide: need.boolean(),
    pyrethroidMixNote: maybe.oneOf(PYRETHROID_MIX_NOTES),
    tankMixContainsOtherInsecticide: need.boolean(),
    hiveDistanceM: need.number({ min: 0, max: 100_000, description: 'Metres to the nearest bee hive' }),
    // Without a yes, a hive within 60 m closes a B1 or B2 pass during daily bee flight.
    beekeeperConsent: maybe.boolean(),
  },
  evaluate: ({ parcelName = '', ...input }) => evaluateBeeProtectionB1B4({ parcelName, ...input }),
})

export const CopperFungicideCapAction = defineAssessment({
  name: 'CopperFungicideCapAction',
  description: 'Track metallic copper fungicide applications against EU Reg. 2018/1981 7-year and organic annual caps',
  path: '/api/agronomy/copper-cap',
  limit: 'agronomy-copper-cap',
  fields: {
    parcelName: maybe.string(),
    crop: need.oneOf(['vineyard', 'orchard', 'hops', 'potato']),
    scheme: need.oneOf(['eu_standard', 'eu_organic', 'bioland_demeter']),
    priorSixYearsAppliedKgCuHa: need.number({ min: 0 }),
    currentYearAppliedKgCuHa: need.number({ min: 0 }),
    plannedNextPassKgCuHa: need.number({ min: 0 }),
    topsoilCopperMgPerKg: need.number({ min: 0 }),
    // Two letters, such as DE. Left out, the stricter German limit applies.
    country: maybe.string({ maxLength: 2 }),
  },
  evaluate: ({ parcelName = '', ...input }) => evaluateCopperFungicideCap({ parcelName, ...input }),
})

export const SprayerWashpadAction = defineAssessment({
  name: 'SprayerWashpadAction',
  description: 'Size Phytobac/biobed substrate and verify German WHG zero-discharge sprayer wash-pad compliance',
  path: '/api/agronomy/washpad',
  limit: 'agronomy-washpad',
  fields: {
    facilityName: maybe.string(),
    annualRinsateLiters: need.number({ min: 0 }),
    substrateVolumeM3: need.number({ min: 0.01 }),
    substrateMoisturePct: need.number({ min: 0, max: 100 }),
    hasRainRoofCover: need.boolean(),
    stormDrainIsolated: need.boolean(),
    inFieldTripleRinsePerformed: need.boolean(),
  },
  evaluate: ({ facilityName = '', ...input }) => evaluateSprayerWashpadPhytobac({ facilityName, ...input }),
})
