import {
  analyzeRecurringHotspots,
  assessFrostInversionRisk,
  assessSoilTrafficability,
  computeCarbonMrvSummary,
  computeCropWaterStress,
  CWSI_CROPS,
} from '../../Support/agronomy/field-science'
import { evaluateWeatherWindow } from '../../Support/agronomy/sustainability'
import { AssessmentRefusal, defineAssessment, maybe, need } from '../../Support/assessment'

const airTempC = () => need.number({ min: -60, max: 65 })

/**
 * `POST /api/agronomy/assess`
 *
 * Deterministic agronomy assessment endpoint covering orchard radiation-frost
 * inversion mixing, CWSI deficit irrigation, soil compaction trafficability,
 * EU CRCF carbon MRV, recurring hotspot clustering, and spray/flight windows.
 * Each block is optional, and complete when it is sent.
 */
export default defineAssessment({
  name: 'FieldScienceAction',
  description: 'Evaluate frost inversion, CWSI irrigation, soil compaction, carbon MRV, and weather windows',
  path: '/api/agronomy/assess',
  limit: 'agronomy-assess',
  fields: {
    frost: maybe.object({
      airTempAt1_5mC: airTempC(),
      inversionTempAt15mC: airTempC(),
      dewPointC: need.number({ min: -100, max: 65 }),
      windSpeedMs: need.number({ min: 0, max: 100 }),
      cloudCoverOctas: need.number({ min: 0, max: 8 }),
      // Left out, the check uses the most sensitive blossom of the orchard frost table.
      blossomDamageThresholdC: maybe.number({ min: -30, max: 10 }),
    }),
    irrigation: maybe.object({
      canopyTempC: airTempC(),
      airTempC: airTempC(),
      vaporPressureDeficitKpa: need.number({ min: 0, max: 15 }),
      cropType: need.oneOf(CWSI_CROPS),
    }),
    compaction: maybe.object({
      rainfallLast72hMm: need.number({ min: 0 }),
      topsoilMoisturePercent: need.number({ min: 0, max: 100 }),
      clayPercent: need.number({ min: 0, max: 100 }),
      machineryAxleLoadTonnes: need.number({ min: 0 }),
    }),
    carbon: maybe.object({
      farmName: maybe.string({ maxLength: 120 }),
      seasonYear: need.integer({ min: 2000, max: 2100 }),
      coverCropHectares: need.number({ min: 0 }),
      reducedTillageHectares: need.number({ min: 0 }),
      avoidedHerbicidePassesHa: need.number({ min: 0 }),
      avoidedNitrogenKg: need.number({ min: 0 }),
    }),
    weather: maybe.object({
      windSpeedMs: need.number({ min: 0, max: 100 }),
      gustSpeedMs: need.number({ min: 0, max: 120 }),
      rainMmH: need.number({ min: 0 }),
      temperatureC: airTempC(),
      humidityPercent: need.number({ min: 0, max: 100 }),
      dewPointC: need.number({ min: -100, max: 65 }),
      visibilityM: need.number({ min: 0 }),
      inversionPresent: need.boolean(),
    }),
    hotspots: maybe.array(need.object({
      season: need.string({ maxLength: 40 }),
      kind: need.string({ maxLength: 80 }),
      x: need.number(),
      y: need.number(),
    }), { maxItems: 1000 }),
    cellSize: maybe.number({ min: 0.02, max: 1 }),
  },
  evaluate: ({ frost, irrigation, compaction, carbon, weather, hotspots, cellSize }) => {
    const result = {
      ...(frost ? { frost: assessFrostInversionRisk(frost) } : {}),
      ...(irrigation ? { irrigation: computeCropWaterStress(irrigation) } : {}),
      ...(compaction ? { compaction: assessSoilTrafficability(compaction) } : {}),
      ...(carbon ? { carbon: computeCarbonMrvSummary({ ...carbon, farmName: carbon.farmName ?? '' }) } : {}),
      ...(weather ? { weather: evaluateWeatherWindow(weather) } : {}),
      ...(hotspots ? { hotspots: analyzeRecurringHotspots(hotspots, cellSize) } : {}),
    }
    if (Object.keys(result).length === 0)
      throw new AssessmentRefusal('Provide at least one assessment block: frost, irrigation, compaction, carbon, weather, or hotspots.')
    return result
  },
})
