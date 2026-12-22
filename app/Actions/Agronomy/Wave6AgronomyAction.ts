import type { AssessmentField } from '../../Support/assessment'
import type { SensitiveFeatureGeometry } from '../../Support/geospatial/buffer-zones'
import { BBCH_CROPS, forecastBbchStage } from '../../Support/agronomy/bbch-gdd'
import { computeNutrientBalance } from '../../Support/agronomy/nutrient-balance'
import { evaluateHerbicideResistanceRisk, HRAC_GROUPS } from '../../Support/agronomy/resistance-guard'
import { defineAssessment, maybe, need } from '../../Support/assessment'
import { evaluateDriftBufferZones, isSensitiveFeatureGeometry, SENSITIVE_FEATURE_KINDS } from '../../Support/geospatial/buffer-zones'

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

const kilograms = () => need.number({ min: 0 })

export const NutrientBalanceAction = defineAssessment({
  name: 'NutrientBalanceAction',
  description: 'Compute the farm-gate nitrogen and phosphate balance and check the 170 kg organic N ceiling',
  path: '/api/agronomy/nutrient-balance',
  limit: 'agronomy-nutrient',
  fields: {
    farmName: maybe.string(),
    seasonYear: seasonYear(),
    arableHectares: need.number({ min: 0.01 }),
    mineralNitrogenKg: kilograms(),
    organicManureNitrogenKg: kilograms(),
    // Leaving fixation out would lower the surplus, so it is asked for: 0 without legumes.
    legumeFixationNitrogenKg: kilograms(),
    harvestNitrogenOfftakeKg: kilograms(),
    mineralP2o5Kg: kilograms(),
    organicP2o5Kg: kilograms(),
    harvestP2o5OfftakeKg: kilograms(),
    priorTwoYearsNitrogenBalanceKgHa: maybe.array(need.number(), { maxItems: 2 }),
  },
  evaluate: input => computeNutrientBalance({ ...input, farmName: input.farmName ?? '' }),
})

export const BbchForecastAction = defineAssessment({
  name: 'BbchForecastAction',
  description: 'Forecast BBCH 00-99 crop growth stage and BienSchV flowering bee lock from GDD',
  path: '/api/agronomy/bbch-forecast',
  limit: 'agronomy-bbch',
  fields: {
    crop: need.oneOf(BBCH_CROPS),
    accumulatedGdd: need.number({ min: 0 }),
  },
  evaluate: forecastBbchStage,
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

export default ResistanceCheckAction
