import type { FertigationSalt } from '../../Support/agronomy/fertigation'
import type { StripTrialPair } from '../../Support/agronomy/strip-trial'
import { createHash } from 'node:crypto'
import { Action } from '@stacksjs/actions'
import { rateLimit } from '@stacksjs/router'
import { evaluateFertigationMix } from '../../Support/agronomy/fertigation'
import { evaluateForestryAndWildfire } from '../../Support/agronomy/forestry-wildfire'
import { evaluateSoilErosion } from '../../Support/agronomy/soil-erosion'
import { analyzeStripTrial } from '../../Support/agronomy/strip-trial'
import { evaluateViticultureStatus } from '../../Support/agronomy/viticulture'
import { generateTypeScriptSdkSource } from '../../Support/sdk-generator'
import { clampArray, missingFields } from '../../Support/validation-guards'

function getBody(request: RequestInstance): Record<string, any> {
  return (request as unknown as { jsonBody?: Record<string, any> }).jsonBody ?? {}
}

export const SoilErosionAction = new Action({
  name: 'SoilErosionAction',
  description: 'Evaluate ABAG/RUSLE annual soil loss and German GAEC 5 (KWasser1/2) slope plowing restrictions',
  method: 'POST',

  async handle(request: RequestInstance) {
    await rateLimit('agronomy-soil-erosion', 60).per('minute')
    const body = getBody(request)
    // The field's slope, length and the tillage planned come from the farmer; none is assumed.
    const missing = ['slopePercent', 'slopeLengthM', 'tillageMode'].filter(key => body[key] === undefined || body[key] === null || String(body[key]).trim() === '')
    if (missing.length > 0)
      return Response.json({ ok: false, error: `Required: ${missing.join(', ')}.` }, { status: 422 })
    const optional = (key: string): number | undefined => body[key] === undefined || body[key] === null || String(body[key]).trim() === '' ? undefined : Number(body[key])
    const data = evaluateSoilErosion({
      fieldName: String(body.fieldName ?? ''),
      slopePercent: Number(body.slopePercent),
      slopeLengthM: Number(body.slopeLengthM),
      tillageMode: body.tillageMode as 'moldboard_plow' | 'mulch_till' | 'strip_till' | 'no_till_direct',
      designatedErosionClass: body.designatedErosionClass,
      contourFarming: Boolean(body.contourFarming),
      winterCoverCrop: Boolean(body.winterCoverCrop),
      immediateSowing: Boolean(body.immediateSowing),
      wideRowCrop: Boolean(body.wideRowCrop),
      rainfallErosivityR: optional('rainfallErosivityR'),
      soilErodibilityK: optional('soilErodibilityK'),
      monthNumber: optional('monthNumber'),
      dayOfMonth: optional('dayOfMonth'),
    })
    return Response.json({ ok: true, data })
  },
})

export const ForestryWildfireAction = new Action({
  name: 'ForestryWildfireAction',
  description: 'Evaluate spruce bark-beetle swarming, timber volume (Fm), and wildfire index WBI 1-5',
  method: 'POST',

  async handle(request: RequestInstance) {
    await rateLimit('agronomy-forestry', 60).per('minute')
    const body = getBody(request)
    const missing = missingFields(body, ['hectares', 'dominantSpecies', 'airTempMaxC', 'relativeHumidityPct', 'daysSinceRain'])
    if (missing.length > 0)
      return Response.json({ ok: false, error: `Required: ${missing.join(', ')}.` }, { status: 422 })
    const optional = (key: string): number | undefined => missingFields(body, [key]).length > 0 ? undefined : Number(body[key])
    const data = evaluateForestryAndWildfire({
      parcelName: String(body.parcelName ?? ''),
      hectares: Number(body.hectares),
      dominantSpecies: body.dominantSpecies as 'spruce' | 'pine' | 'oak' | 'beech',
      standingVolumeFmPerHa: optional('standingVolumeFmPerHa'),
      timberPriceEurPerFm: optional('timberPriceEurPerFm'),
      airTempMaxC: Number(body.airTempMaxC),
      relativeHumidityPct: Number(body.relativeHumidityPct),
      daysSinceRain: Number(body.daysSinceRain),
      accumulatedThermalSumAbove8C: optional('accumulatedThermalSumAbove8C'),
    })
    return Response.json({ ok: true, data })
  },
})

export const ViticultureAction = new Action({
  name: 'ViticultureAction',
  description: 'Evaluate grape Oechsle Praedikat readiness and Peronospora downy mildew infection risk',
  method: 'POST',

  async handle(request: RequestInstance) {
    await rateLimit('agronomy-viticulture', 60).per('minute')
    const body = getBody(request)
    const data = evaluateViticultureStatus({
      vineyardName: String(body.vineyardName ?? 'South Riesling Terrace'),
      grapeVariety: String(body.grapeVariety ?? 'Riesling'),
      mustWeightOechsle: Number(body.mustWeightOechsle ?? 88),
      titratableAcidityGL: Number(body.titratableAcidityGL ?? 8.2),
      rainfall24hMm: Number(body.rainfall24hMm ?? 6),
      nightMinTempC: Number(body.nightMinTempC ?? 12),
      leafWetnessHours: Number(body.leafWetnessHours ?? 6),
    })
    return Response.json({ ok: true, data })
  },
})

export const StripTrialAction = new Action({
  name: 'StripTrialAction',
  description: 'Run paired t-test yield significance and net ROI analysis on split-field strip trials',
  method: 'POST',

  async handle(request: RequestInstance) {
    await rateLimit('agronomy-strip-trial', 60).per('minute')
    const body = getBody(request)
    const pairs: StripTrialPair[] = Array.isArray(body.pairs) && body.pairs.length > 0
      ? clampArray(body.pairs, 500) as StripTrialPair[]
      : [
          { stripLabel: 'Rep 1', controlYieldDtHa: 78, treatmentYieldDtHa: 83 },
          { stripLabel: 'Rep 2', controlYieldDtHa: 76, treatmentYieldDtHa: 81.5 },
          { stripLabel: 'Rep 3', controlYieldDtHa: 80, treatmentYieldDtHa: 84.5 },
          { stripLabel: 'Rep 4', controlYieldDtHa: 77, treatmentYieldDtHa: 82 },
        ]
    const data = analyzeStripTrial({
      trialName: String(body.trialName ?? 'Variable-Rate N Strip Trial'),
      cropPriceEurPerDt: Number(body.cropPriceEurPerDt ?? 22),
      extraTreatmentCostEurHa: Number(body.extraTreatmentCostEurHa ?? 35),
      pairs,
    })
    return Response.json({ ok: true, data })
  },
})

export const FertigationAction = new Action({
  name: 'FertigationAction',
  description: 'Verify drip fertigation EC/pH and enforce Tank A/B calcium-phosphate/sulfate separation',
  method: 'POST',

  async handle(request: RequestInstance) {
    await rateLimit('agronomy-fertigation', 60).per('minute')
    const body = getBody(request)
    const salts = (Array.isArray(body.salts) && body.salts.length > 0
      ? clampArray(body.salts, 32)
      : ['calcium_nitrate', 'potassium_nitrate']) as FertigationSalt[]
    const data = evaluateFertigationMix({
      targetEcMsCm: Number(body.targetEcMsCm ?? 2.2),
      sourceWaterEcMsCm: Number(body.sourceWaterEcMsCm ?? 0.5),
      dripLinePh: Number(body.dripLinePh ?? 5.9),
      injectionRatio1ToN: body.injectionRatio1ToN !== undefined ? Number(body.injectionRatio1ToN) : undefined,
      singleStockTankMode: Boolean(body.singleStockTankMode),
      salts,
    })
    return Response.json({ ok: true, data })
  },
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
      catch {}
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
