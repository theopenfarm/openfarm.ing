import { createHash } from 'node:crypto'
import { Action } from '@stacksjs/actions'
import { rateLimit } from '@stacksjs/router'
import { evaluateFertigationMix, FERTIGATION_SALTS } from '../../Support/agronomy/fertigation'
import { evaluateForestryAndWildfire, FOREST_SPECIES } from '../../Support/agronomy/forestry-wildfire'
import { DESIGNATED_EROSION_CLASSES, EROSION_TILLAGE_MODES, evaluateSoilErosion } from '../../Support/agronomy/soil-erosion'
import { analyzeStripTrial } from '../../Support/agronomy/strip-trial'
import { evaluateViticultureStatus } from '../../Support/agronomy/viticulture'
import { defineAssessment, maybe, need } from '../../Support/assessment'
import { generateTypeScriptSdkSource } from '../../Support/sdk-generator'

export const SoilErosionAction = defineAssessment({
  name: 'SoilErosionAction',
  description: 'Evaluate ABAG/RUSLE annual soil loss and German GAEC 5 (KWasser1/2) slope plowing restrictions',
  path: '/api/agronomy/soil-erosion',
  limit: 'agronomy-soil-erosion',
  fields: {
    fieldName: maybe.string({ maxLength: 120 }),
    slopePercent: need.number({ min: 0, max: 200 }),
    slopeLengthM: need.number({ min: 0.1 }),
    tillageMode: need.oneOf(EROSION_TILLAGE_MODES),
    // Without its class or its R and K a field may not be ploughed; without R and K there is no loss figure.
    designatedErosionClass: maybe.oneOf(DESIGNATED_EROSION_CLASSES),
    rainfallErosivityR: maybe.number({ min: 0.1 }),
    soilErodibilityK: maybe.number({ min: 0.01, max: 1 }),
    // These two only ever lower the estimate, or lift a restriction, when they are true.
    contourFarming: maybe.boolean(),
    winterCoverCrop: maybe.boolean(),
    // The check blocks ploughing that turns on one of these and names it.
    immediateSowing: maybe.boolean(),
    wideRowCrop: maybe.boolean(),
    monthNumber: maybe.integer({ min: 1, max: 12 }),
    dayOfMonth: maybe.integer({ min: 1, max: 31 }),
  },
  evaluate: input => evaluateSoilErosion({ ...input, fieldName: input.fieldName ?? '' }),
})

export const ForestryWildfireAction = defineAssessment({
  name: 'ForestryWildfireAction',
  description: 'Evaluate spruce bark-beetle swarming, timber volume (Fm), and wildfire index WBI 1-5',
  path: '/api/agronomy/forestry',
  limit: 'agronomy-forestry',
  fields: {
    parcelName: maybe.string({ maxLength: 120 }),
    hectares: need.number({ min: 0.0001 }),
    dominantSpecies: need.oneOf(FOREST_SPECIES),
    airTempMaxC: need.number({ min: -50, max: 60 }),
    relativeHumidityPct: need.number({ min: 0, max: 100 }),
    daysSinceRain: need.number({ min: 0 }),
    // Without the stand's own figures there is no volume or value.
    standingVolumeFmPerHa: maybe.number({ min: 0 }),
    timberPriceEurPerFm: maybe.number({ min: 0 }),
    // Without it a warm day in spruce counts as swarming.
    accumulatedThermalSumAbove8C: maybe.number({ min: 0 }),
  },
  evaluate: input => evaluateForestryAndWildfire({ ...input, parcelName: input.parcelName ?? '' }),
})

export const ViticultureAction = defineAssessment({
  name: 'ViticultureAction',
  description: 'Evaluate grape Oechsle Praedikat readiness and Peronospora downy mildew infection risk',
  path: '/api/agronomy/viticulture',
  limit: 'agronomy-viticulture',
  fields: {
    vineyardName: maybe.string({ maxLength: 120 }),
    grapeVariety: maybe.string({ maxLength: 80 }),
    mustWeightOechsle: need.number({ min: 0, max: 400 }),
    titratableAcidityGL: need.number({ min: 0.1, max: 50 }),
    rainfall24hMm: need.number({ min: 0 }),
    nightMinTempC: need.number({ min: -50, max: 60 }),
    leafWetnessHours: need.number({ min: 0 }),
  },
  evaluate: input => evaluateViticultureStatus({ ...input, vineyardName: input.vineyardName ?? '', grapeVariety: input.grapeVariety ?? '' }),
})

export const StripTrialAction = defineAssessment({
  name: 'StripTrialAction',
  description: 'Run paired t-test yield significance and net ROI analysis on split-field strip trials',
  path: '/api/agronomy/strip-trial',
  limit: 'agronomy-strip-trial',
  fields: {
    trialName: maybe.string({ maxLength: 120 }),
    cropPriceEurPerDt: need.number({ min: 0 }),
    extraTreatmentCostEurHa: need.number({ min: 0 }),
    pairs: need.array(need.object({
      stripLabel: maybe.string(),
      controlYieldDtHa: need.number({ min: 0 }),
      treatmentYieldDtHa: need.number({ min: 0 }),
    }), { minItems: 2, maxItems: 500 }),
  },
  evaluate: input => analyzeStripTrial({ ...input, trialName: input.trialName ?? '' }),
})

export const FertigationAction = defineAssessment({
  name: 'FertigationAction',
  description: 'Verify drip fertigation EC/pH and enforce Tank A/B calcium-phosphate/sulfate separation',
  path: '/api/agronomy/fertigation',
  limit: 'agronomy-fertigation',
  fields: {
    targetEcMsCm: need.number({ min: 0 }),
    sourceWaterEcMsCm: need.number({ min: 0 }),
    dripLinePh: need.number({ min: 0, max: 14 }),
    singleStockTankMode: need.boolean(),
    salts: need.array(need.oneOf(FERTIGATION_SALTS), { minItems: 1 }),
  },
  evaluate: evaluateFertigationMix,
})

export const TypeScriptSdkAction = new Action({
  name: 'TypeScriptSdkAction',
  description: 'Download auto-generated zero-dependency TypeScript client SDK derived from OpenAPI 3.1',
  method: 'GET',

  async handle(request: RequestInstance) {
    await rateLimit('sdk-typescript', 60).per('minute')
    const rawUrl = (request as unknown as { url?: string }).url
    let baseUrl = 'https://openfarm.ing'
    if (rawUrl) {
      try {
        const u = new URL(rawUrl, 'https://openfarm.ing')
        if (u.origin && u.origin !== 'null')
          baseUrl = u.origin
      }
      catch {
        // The public address stays in the generated client.
      }
    }
    const source = generateTypeScriptSdkSource(baseUrl)
    const etag = `W/"${createHash('sha256').update(source).digest('hex').slice(0, 20)}"`
    const ifNoneMatch = (request as unknown as { headers?: Headers }).headers?.get?.('if-none-match')
    const normTag = etag.replace(/^W\//, '')
    const matchesEtag = Boolean(
      ifNoneMatch && (
        ifNoneMatch.trim() === '*'
        || ifNoneMatch.split(',').some(tag => tag.trim().replace(/^W\//, '') === normTag)
      ),
    )
    if (matchesEtag)
      return new Response(null, { status: 304, headers: { 'ETag': etag, 'Cache-Control': 'public, max-age=300' } })

    return new Response(source, {
      status: 200,
      headers: {
        'Content-Type': 'text/typescript; charset=utf-8',
        'Content-Disposition': 'inline; filename="openfarming-sdk.ts"',
        'Cache-Control': 'public, max-age=300',
        'ETag': etag,
      },
    })
  },
})

export default SoilErosionAction
