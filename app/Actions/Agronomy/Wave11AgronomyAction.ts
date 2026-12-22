import { evaluateApiaryAndPollinators, SPRAY_BEE_CLASSES } from '../../Support/agronomy/apiary-pollinator'
import { EU_14_ALLERGENS } from '../../Support/agronomy/allergen-words'
import { evaluateDrainageNitrate } from '../../Support/agronomy/drainage-nitrate'
import { evaluateGreenhouseClimate, GREENHOUSE_CROPS } from '../../Support/agronomy/greenhouse-vpd'
import { buildHofladenLmivLabel, buildLotRecallManifest } from '../../Support/agronomy/hofladen-recall'
import { evaluateOrganicCertificationAudit, ORGANIC_CROP_KINDS } from '../../Support/agronomy/organic-audit'
import { evaluateParametricInsurance } from '../../Support/agronomy/parametric-insurance'
import { type AssessmentField, type AssessmentFields, AssessmentRefusal, assessmentRefusal, defineAssessment, jsonBodyOf, maybe, need, parseAssessmentInput } from '../../Support/assessment'

export const GreenhouseVpdAction = defineAssessment({
  name: 'GreenhouseVpdAction',
  description: 'Evaluate greenhouse VPD, dew-point Botrytis condensation margin, and CO2 enrichment dosing',
  path: '/api/agronomy/greenhouse-vpd',
  limit: 'agronomy-greenhouse-vpd',
  fields: {
    houseName: maybe.string({ maxLength: 120 }),
    crop: maybe.oneOf(GREENHOUSE_CROPS),
    airTempC: need.number({ min: -40, max: 70 }),
    leafTempC: need.number({ min: -40, max: 70 }),
    relativeHumidityPct: need.number({ min: 1, max: 100 }),
    co2Ppm: need.number({ min: 0, max: 10_000 }),
    roofVentOpenPct: need.number({ min: 0, max: 100 }),
  },
  evaluate: input => evaluateGreenhouseClimate({ ...input, houseName: input.houseName ?? '' }),
})

export const ApiaryPollinatorAction = defineAssessment({
  name: 'ApiaryPollinatorAction',
  description: 'Evaluate Varroa mite drop threshold, organic treatment window, and 48h beekeeper spray notice',
  path: '/api/agronomy/apiary',
  limit: 'agronomy-apiary',
  fields: {
    apiaryName: maybe.string({ maxLength: 120 }),
    hiveCount: need.integer({ min: 0 }),
    naturalMiteDropPerDay: need.number({ min: 0 }),
    monthNumber: need.integer({ min: 1, max: 12 }),
    nearbySprayScheduledWithin48h: need.boolean(),
    // Left out, a planned spray is treated as B1, the class with the strictest rule.
    sprayBeeClass: maybe.oneOf(SPRAY_BEE_CLASSES),
    pollinationFeeEurPerHive: maybe.number({ min: 0 }),
  },
  evaluate: input => evaluateApiaryAndPollinators({ ...input, apiaryName: input.apiaryName ?? '' }),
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

export const DrainageNitrateAction = defineAssessment({
  name: 'DrainageNitrateAction',
  description: 'Evaluate tile-drainage nitrate against EU 50 mg/L directive and controlled-weir retention',
  path: '/api/agronomy/drainage-nitrate',
  limit: 'agronomy-drainage-nitrate',
  fields: {
    fieldName: maybe.string({ maxLength: 120 }),
    drainageNitrateMgPerL: need.number({ min: 0 }),
    autumnResidualNminKgHa: need.number({ min: 0 }),
    soilMoistureDeficitMm: need.number(),
    catchCropEstablished: need.boolean(),
    controlledWeirInstalled: need.boolean(),
  },
  evaluate: input => evaluateDrainageNitrate({ ...input, fieldName: input.fieldName ?? '' }),
})

export const ParametricInsuranceAction = defineAssessment({
  name: 'ParametricInsuranceAction',
  description: 'Monitor seasonal rainfall deficit and flowering heat-days for parametric weather-index payouts',
  path: '/api/agronomy/parametric-insurance',
  limit: 'agronomy-parametric-insurance',
  // A trigger certificate is only ever written for the policy and weather it is given.
  fields: {
    policyNumber: need.string({ maxLength: 64 }),
    insuredHectares: need.number({ min: 0.0001 }),
    sumInsuredEurPerHa: need.number({ min: 0.01 }),
    seasonalRainMm: need.number({ min: 0 }),
    baseline30YrRainMm: need.number({ min: 0.1 }),
    floweringHeatDaysAbove32C: need.integer({ min: 0 }),
  },
  evaluate: evaluateParametricInsurance,
})

export default GreenhouseVpdAction
