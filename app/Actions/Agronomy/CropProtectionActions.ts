import type { AssessmentField } from '../../Support/assessment'
import type { SensitiveFeatureGeometry } from '../../Support/geospatial/buffer-zones'
import { Action } from '@stacksjs/actions'
import { db } from '@stacksjs/database'
import { rateLimit } from '@stacksjs/router'
import { BEE_HAZARD_CLASSES, evaluateBeeProtectionB1B4, PYRETHROID_MIX_NOTES } from '../../Support/agronomy/bee-protection-b1b4'
import { evaluateCopperFungicideCap } from '../../Support/agronomy/copper-fungicide-cap'
import { DISEASE_MODEL_CROPS, evaluateCropDiseaseRisk } from '../../Support/agronomy/disease-models'
import { BVL_NW_CODES, evaluateDriftWaterAndSeedDust } from '../../Support/agronomy/drift-water-matrix'
import { evaluateDuevRedZoneCompliance } from '../../Support/agronomy/duev-red-zone-compliance'
import { evaluateGaecCapConditionality } from '../../Support/agronomy/gaec-cap-conditionality'
import { evaluateIpmCompliance } from '../../Support/agronomy/ipm-compliance'
import { evaluateMrlResidueCompliance } from '../../Support/agronomy/mrl-residue-compliance'
import { evaluateMycotoxinGuard } from '../../Support/agronomy/mycotoxin-guard'
import { checkFieldEntryClearance, FIELD_ENTRY_ACTIVITIES, listFieldSprayLockouts, LOCKOUT_LIMITS, recordFieldSprayLockout, voidFieldSprayLockout } from '../../Support/agronomy/phi-rei-lockout'
import { AERIAL_TERRAINS, APPLICATION_PLATFORMS, evaluatePflSchGGate, JKI_DRIFT_CLASSES } from '../../Support/agronomy/pflschg-gate'
import { evaluateSubstanceBanAndNtMatrix, GLYPHOSATE_PURPOSES, NT_CONDITION_CODES } from '../../Support/agronomy/pflschanwv-substance'
import { evaluatePppAuthorisation } from '../../Support/agronomy/ppp-authorisation'
import { evaluatePppDisposalCompliance } from '../../Support/agronomy/ppp-disposal-and-empties'
import { evaluatePppStorageCompliance } from '../../Support/agronomy/ppp-storage'
import { evaluateHerbicideResistanceRisk, HRAC_GROUPS } from '../../Support/agronomy/resistance-guard'
import { evaluateSeedAndBiocontrolCompliance } from '../../Support/agronomy/seed-and-biocontrol-compliance'
import { evaluateSeedPotatoVirus } from '../../Support/agronomy/seed-potato-virus'
import { SLURRY_CROPS } from '../../Support/agronomy/slurry-spreading'
import { evaluateSprayerWashpadPhytobac } from '../../Support/agronomy/sprayer-washpad-phytobac'
import { CHEMICAL_FAMILIES, DRIFT_REDUCTION_CLASSES, evaluateTankMixPlan, FORMULATIONS, RATE_UNITS } from '../../Support/agronomy/tank-mix'
import { evaluateThermalInversionSpray } from '../../Support/agronomy/thermal-inversion-spray'
import { evaluateWsgProtectionZone, WSG_ZONES } from '../../Support/agronomy/water-protection-wsg-check'
import { evaluateWeedThreshold } from '../../Support/agronomy/weed-threshold'
import { assessmentRefusal, bodyOrForm, defineAssessment, maybe, need, parseAssessmentInput, publishRequest } from '../../Support/assessment'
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

publishRequest('/api/agronomy/phi-rei', LOCKOUT_FIELDS)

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

export const PflSchGGateAction = defineAssessment({
  name: 'PflSchGGateAction',
  description: 'Evaluate PflSchG (§3/§9/§11/§12/§16/§18), PflSchAnwV, PflSchGerätV, Reg. (EC) 1107/2009, Dir. 2009/128/EC IPM, and Reg. (EU) 2023/564 pre-spray compliance',
  path: '/api/agronomy/pflschg-gate',
  limit: 'agronomy-pflschg-gate',
  fields: {
    operatorSachkundeId: need.string({ maxLength: 80 }),
    lastFortbildungDateIso: need.timestamp(),
    sprayerInspectionExpiresAtIso: need.timestamp(),
    applicationPlatform: need.oneOf(APPLICATION_PLATFORMS),
    bvlRegistrationNo: need.string({ maxLength: 32 }),
    productName: need.string({ maxLength: 160 }),
    productAuthorisationExpiresAtIso: need.timestamp(),
    revokedImmediateBan: need.boolean(),
    useUpDeadlineIso: maybe.timestamp(),
    requiredJkiDriftClassPct: need.oneOf(JKI_DRIFT_CLASSES),
    installedJkiDriftClassPct: need.oneOf(JKI_DRIFT_CLASSES),
    requiredWaterwayBufferM: need.number({ min: 0, max: 500 }),
    actualWaterwayDistanceM: need.number({ min: 0, max: 100_000 }),
    permanentGreenStripAlongWater: maybe.boolean(),
    slopeTowardWaterPercent: need.number({ min: 0, max: 100 }),
    vegetatedRunoffStripM: maybe.number({ min: 0, max: 500 }),
    productCarriesNw800DrainageBan: need.boolean(),
    // Required once the label carries NW800, or NG.
    parcelTileDrained: maybe.boolean(),
    productCarriesNgGroundwaterBan: need.boolean(),
    inGroundwaterSensitivityZone: maybe.boolean(),
    operatorPpeVerified: need.boolean(),
    ipmThresholdVerified: need.boolean(),
    nonChemicalAlternativesEvaluated: need.boolean(),
    sealedOrNonAgriculturalSurface: need.boolean(),
    nonAgriculturalExemptionRef: maybe.string({ maxLength: 120 }),
    inPflSchAnwVProtectedArea: need.boolean(),
    protectedAreaExemptionRef: maybe.string({ maxLength: 120 }),
    aerialExemptionRef: maybe.string({ maxLength: 120 }),
    aerialExemptionExpiresAtIso: maybe.timestamp(),
    aerialTerrain: maybe.oneOf(AERIAL_TERRAINS),
    aerialAdvanceNoticeHours: maybe.number({ min: 0, max: 1000 }),
    cropEppoCode: need.string({ maxLength: 12 }),
    iacsParcelOrCoords: need.string({ maxLength: 120 }),
    bbchStage: maybe.integer({ min: 0, max: 99 }),
    evaluatedAtIso: maybe.timestamp(),
  },
  evaluate: evaluatePflSchGGate,
})

export const PppStorageCheckAction = defineAssessment({
  name: 'PppStorageCheckAction',
  description: 'Audit plant-protection chemical store against TRGS 510, GefStoffV §8, WHG bunding, PflSchG §12(5) disposal, EN 1717 air gap, and PAMIRA',
  path: '/api/agronomy/ppp-storage-check',
  limit: 'agronomy-ppp-storage-check',
  fields: {
    storeName: maybe.string({ maxLength: 120 }),
    lockedSachkundeOnlyAccess: need.boolean(),
    originalLabelledContainersOnly: need.boolean(),
    separatedFromFoodAndFeed: need.boolean(),
    totalLiquidVolumeLiters: need.number({ min: 0, max: 1_000_000 }),
    largestContainerLiters: need.number({ min: 0, max: 100_000 }),
    containmentBundCapacityLiters: need.number({ min: 0, max: 1_000_000 }),
    inWaterProtectionZone: need.boolean(),
    floorDrainsSealedOrAbsent: need.boolean(),
    storeTempC: need.number({ min: -40, max: 70 }),
    safetyDataSheetsAndInventoryCurrent: need.boolean(),
    emergencySpillAndEyewashKitReady: need.boolean(),
    expiredPastUseUpProductsInActiveStock: need.integer({ min: 0, max: 10_000 }),
    fillStationEn1717AirGapVerified: need.boolean(),
    emptyContainersTripleRinsedPamira: need.boolean(),
  },
  evaluate: evaluatePppStorageCompliance,
})

export const SubstanceBanCheckAction = defineAssessment({
  name: 'SubstanceBanCheckAction',
  description: 'Check EU/German PflSchAnwV active-substance bans, glyphosate §3b restrictions, and BVL NT101-NT109 terrestrial drift buffer matrix',
  path: '/api/agronomy/substance-ban-check',
  limit: 'agronomy-substance-ban-check',
  fields: {
    activeSubstance: need.string({ maxLength: 80 }),
    glyphosatePurpose: maybe.oneOf(GLYPHOSATE_PURPOSES),
    inWaterOrSpringProtectionArea: need.boolean(),
    inCoreNatureProtectedArea: need.boolean(),
    // Required in a nature area.
    herbicideOrBeeHazardousInsecticide: maybe.boolean(),
    ntConditionCode: need.oneOf(NT_CONDITION_CODES),
    distanceToTerrestrialEdgeStructureM: need.number({ min: 0, max: 100_000 }),
    installedJkiDriftClassPct: need.oneOf(JKI_DRIFT_CLASSES),
    municipalityMeetsKleinstrukturenThreshold: maybe.boolean(),
  },
  evaluate: evaluateSubstanceBanAndNtMatrix,
})

export const DriftWaterMatrixAction = defineAssessment({
  name: 'DriftWaterMatrixAction',
  description: 'Evaluate BVL NW605-642 surface-water buffer & JKI nozzle matrix, NW701/NW706 slope runoff, and NH677-NH681 treated-seed Heubach dust limits',
  path: '/api/agronomy/drift-water-matrix',
  limit: 'agronomy-drift-water-matrix',
  fields: {
    nwConditionCode: need.oneOf(BVL_NW_CODES),
    installedJkiDriftClassPct: need.oneOf(JKI_DRIFT_CLASSES),
    labelBaseDistanceM: need.number({ min: 0, max: 500 }),
    labelDistanceAt50PctM: maybe.number({ min: 0, max: 500 }),
    labelDistanceAt75PctM: maybe.number({ min: 0, max: 500 }),
    labelDistanceAt90PctM: maybe.number({ min: 0, max: 500 }),
    actualWaterwayDistanceM: need.number({ min: 0, max: 100_000 }),
    permanentGreenStripAlongWater: need.boolean(),
    slopeTowardWaterPercent: need.number({ min: 0, max: 100 }),
    vegetatedRunoffStripM: maybe.number({ min: 0, max: 500 }),
    sowingTreatedSeed: need.boolean(),
    pneumaticPlanterDeflectorInstalled: maybe.boolean(),
    seedHeubachDustGPer100kSeeds: maybe.number({ min: 0, max: 100 }),
    windSpeedAtSowingMs: maybe.number({ min: 0, max: 60 }),
  },
  evaluate: evaluateDriftWaterAndSeedDust,
})

export const IpmComplianceAction = defineAssessment({
  name: 'IpmComplianceAction',
  description: 'Audit Integrated Pest Management (PflSchG §3 / Dir. 2009/128/EC Annex III 8 principles), FRAC/IRAC/HRAC MoA rotation, PPE, EN 15695 Cat. 4 cab, and worker re-entry notice',
  path: '/api/agronomy/ipm-check',
  limit: 'agronomy-ipm-check',
  fields: {
    parcelName: need.string({ maxLength: 120 }),
    targetPestOrWeed: need.string({ maxLength: 120 }),
    preventiveCulturalMeasuresDocumented: need.boolean(),
    fieldMonitoringCompleted: need.boolean(),
    economicDamageThresholdExceeded: need.boolean(),
    nonChemicalAlternativeEvaluated: need.boolean(),
    doseMinimizedOrSpotTreated: need.boolean(),
    plannedMoaGroup: need.string({ maxLength: 40 }),
    priorSeasonMoaGroups: need.array(need.string({ maxLength: 40 }), { maxItems: 64 }),
    operatorPpeVerified: need.boolean(),
    cabCat4FilterRequired: need.boolean(),
    cabCat4FilterVerified: maybe.boolean(),
    reentryNoticePostedForWorkers: need.boolean(),
  },
  evaluate: evaluateIpmCompliance,
})

export const PppAuthorisationAction = defineAssessment({
  name: 'PppAuthorisationAction',
  description: 'Verify PflSchG §12 Indikationszulassung, Reg. (EC) 1107/2009 Art. 46 Aufbrauchfrist & Art. 53 emergency derogation, PflSchG §46 GP-number, and EU 2018/848 organic compatibility',
  path: '/api/agronomy/ppp-authorisation-check',
  limit: 'agronomy-ppp-authorisation-check',
  fields: {
    productName: need.string({ maxLength: 120 }),
    bvlRegistrationNumber: need.string({ maxLength: 40 }),
    isParallelImport: need.boolean(),
    parallelImportGpNumber: maybe.string({ maxLength: 40 }),
    indicationMatchesCropAndPest: need.boolean(),
    section22PermitRef: maybe.string({ maxLength: 80 }),
    art53EmergencyPermitRef: maybe.string({ maxLength: 80 }),
    art53ExpiresAtIso: maybe.timestamp(),
    authorisationStatus: need.oneOf(['active', 'grace_period_aufbrauchfrist', 'revoked_immediate_hazard', 'expired'] as const),
    useUpGraceEndsAtIso: maybe.timestamp(),
    organicCertifiedParcel: need.boolean(),
    listedInEuOrganicAnnexI: maybe.boolean(),
    distanceToAdjacentOrganicParcelM: maybe.number({ min: 0, max: 100_000 }),
    plannedApplicationDateIso: need.timestamp(),
  },
  evaluate: evaluatePppAuthorisation,
})

export const MrlResidueCheckAction = defineAssessment({
  name: 'MrlResidueCheckAction',
  description: 'Evaluate EU Reg. (EC) 396/2005 Maximum Residue Levels, baby-food 0.01 mg/kg cap, ARfD/RASFF Art. 19 withdrawal triggers, and Art. 18 lot traceability',
  path: '/api/agronomy/mrl-residue-check',
  limit: 'agronomy-mrl-residue-check',
  fields: {
    lotCode: need.string({ maxLength: 80 }),
    cropName: need.string({ maxLength: 80 }),
    activeSubstance: need.string({ maxLength: 80 }),
    measuredResidueMgPerKg: need.number({ min: 0, max: 100_000 }),
    statutoryEuMrlMgPerKg: need.number({ min: 0, max: 100_000 }),
    substanceAuthorisedForCrop: need.boolean(),
    infantOrBabyFoodContract: need.boolean(),
    arfdUtilizationPct: maybe.number({ min: 0, max: 10_000 }),
    oneStepBackForwardTraceabilityVerified: need.boolean(),
    accreditedLabReportRef: maybe.string({ maxLength: 120 }),
  },
  evaluate: evaluateMrlResidueCompliance,
})

export const DuevRedZoneCheckAction = defineAssessment({
  name: 'DuevRedZoneCheckAction',
  description: 'Audit German DüV §§ 4, 5, 6, 13a Nitrate Red-Zone -20% N reduction, parcel 170 kg organic N cap, winter Sperrfristen, soil state, and waterway slope buffers',
  path: '/api/agronomy/duev-red-zone-check',
  limit: 'agronomy-duev-red-zone-check',
  fields: {
    parcelName: need.string({ maxLength: 120 }),
    inNitrateRedZoneSection13a: need.boolean(),
    landUse: need.oneOf(['arable', 'grassland'] as const),
    fertiliserType: need.oneOf(['mineral_or_slurry', 'solid_manure_or_compost'] as const),
    applicationDateIso: need.timestamp(),
    calculatedNDemandKgHa: need.number({ min: 0, max: 1000 }),
    plannedTotalNKgHa: need.number({ min: 0, max: 1000 }),
    parcelOrganicNKgHa: need.number({ min: 0, max: 1000 }),
    soilFloodedWaterloggedSnowOrFrozen: need.boolean(),
    slopeTowardWaterPercent: need.number({ min: 0, max: 100 }),
    waterwayDistanceM: need.number({ min: 0, max: 100_000 }),
    boundarySpreadingDeviceUsed: need.boolean(),
    // Asked for in the answer (`missingFacts`) when the date, slope or red area makes them decide.
    crop: maybe.oneOf(SLURRY_CROPS),
    lastMainCropHarvestDateIso: maybe.timestamp(),
    sowingDateIso: maybe.timestamp(),
    autumnNitrogenNeedDocumented: maybe.boolean(),
    catchCropUsedAsFeed: maybe.boolean(),
    availableSoilNitrogenKgHa: maybe.number({ min: 0 }),
    nRateKgHa: maybe.number({ min: 0 }),
    ammoniumNRateKgHa: maybe.number({ min: 0 }),
    slopeIncorporationOrCoverMet: maybe.boolean(),
    manureLabAnalysisOnFile: maybe.boolean(),
    annualSoilNminSampleOnFile: maybe.boolean(),
    catchCropGrownBeforeSpringCrop: maybe.boolean(),
    isSpringCropFollowing: maybe.boolean(),
  },
  evaluate: evaluateDuevRedZoneCompliance,
})

export const PppDisposalAction = defineAssessment({
  name: 'PppDisposalAction',
  description: 'Audit PflSchG §12(5) / KrWG AVV 02 01 08* hazardous PPP disposal, PAMIRA triple-rinse empties, and WHG §§ 32/48 rinsate dilution rules',
  path: '/api/agronomy/ppp-disposal-check',
  limit: 'agronomy-ppp-disposal-check',
  fields: {
    bannedOrExpiredUnitsCount: need.integer({ min: 0, max: 100_000 }),
    quarantinedSeparatelyFromActiveStock: need.boolean(),
    certifiedHazardousWasteTransferReceiptOnFile: maybe.boolean(),
    emptyContainersTripleOrPressureRinsed: need.boolean(),
    emptyContainersDrainedDriedCapsRemoved: need.boolean(),
    disposedViaPamiraOrLicensedCollector: need.boolean(),
    burnedOrMunicipalWasteUsed: need.boolean(),
    rinsateHandling: need.oneOf(['in_field_1_to_10_dilution_on_treated_crop', 'closed_phytobac_or_biobed', 'yard_drain_or_ditch_discharge', 'unrinsed_dumping'] as const),
    inFieldRinsateExceedsLabelMaxRate: maybe.boolean(),
  },
  evaluate: evaluatePppDisposalCompliance,
})

export const GaecCapAction = defineAssessment({
  name: 'GaecCapAction',
  description: 'Audit EU CAP 2023-2027 Conditionality (Reg. (EU) 2021/2115 & German GAPKondV GLÖZ 1, 2, 4, 5, 6, 7, 8) cross-compliance duties',
  path: '/api/agronomy/gaec-cap-check',
  limit: 'agronomy-gaec-cap-check',
  fields: {
    parcelName: need.string({ maxLength: 120 }),
    permanentGrasslandPloughedWithoutPermit: need.boolean(),
    peatlandOrWetlandDrainedOrDeepPloughed: need.boolean(),
    waterwayBufferStripM: need.number({ min: 0, max: 500 }),
    erosionClass: need.oneOf(['none', 'KWasser1', 'KWasser2'] as const),
    winterPloughingPerformedDecToFeb: maybe.boolean(),
    arableWinterSoilCoverPct: need.number({ min: 0, max: 100 }),
    consecutiveYearsSameMainCrop: need.integer({ min: 1, max: 50 }),
    landscapeElementRemovedOrHedgeCutInBreedingBan: need.boolean(),
  },
  evaluate: evaluateGaecCapConditionality,
})

export const SeedBiocontrolAction = defineAssessment({
  name: 'SeedBiocontrolAction',
  description: 'Verify EU Reg. (EU) 2016/2031 Plant Passports & quarantine-pest duties, German SaatG/SortG §10a Nachbau, and BNatSchG §40 biological control release rules',
  path: '/api/agronomy/seed-biocontrol-check',
  limit: 'agronomy-seed-biocontrol',
  fields: {
    lotOrBatchName: need.string({ maxLength: 120 }),
    isRegulatedPlantMaterial: need.boolean(),
    euPlantPassportVerifiedAndArchived3Yr: maybe.boolean(),
    quarantinePestSuspected: need.boolean(),
    pflanzenschutzdienstNotifiedAndQuarantined: maybe.boolean(),
    isFarmSavedSeedNachbau: need.boolean(),
    isProtectedHybridVariety: maybe.boolean(),
    nachbauDeclarationFiled: maybe.boolean(),
    releasesBiologicalControlAgent: need.boolean(),
    agentIsIndigenousOrAuthorisedInGermany: maybe.boolean(),
    bnatschgSection40PermitRef: maybe.string({ maxLength: 120 }),
  },
  evaluate: evaluateSeedAndBiocontrolCompliance,
})

export const WsgProtectionAction = defineAssessment({
  name: 'WsgProtectionAction',
  description: 'Audit German WHG §§ 51/52 & SchALVO Drinking-Water Protection Zones (WSG I, II, III) bans on slurry, W-Auflagen PPP, clamps, and autumn nitrate',
  path: '/api/agronomy/wsg-protection-check',
  limit: 'agronomy-wsg-protection',
  fields: {
    parcelName: need.string({ maxLength: 120 }),
    wsgZone: need.oneOf(WSG_ZONES),
    agriculturalActivityPlanned: need.boolean(),
    slurryManureOrGrazingPlanned: need.boolean(),
    pppHasGroundwaterOrWZoneRestriction: need.boolean(),
    fieldEdgeManureOrSilageClampPlanned: need.boolean(),
    autumnResidualNitrateKgHa: maybe.number({ min: 0, max: 1000 }),
    writtenWaterAuthorityExemptionRef: maybe.string({ maxLength: 120 }),
  },
  evaluate: evaluateWsgProtectionZone,
})
