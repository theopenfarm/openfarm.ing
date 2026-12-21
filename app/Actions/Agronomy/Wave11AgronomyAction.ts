import type { EuAllergen } from '../../Support/agronomy/hofladen-recall'
import { Action } from '@stacksjs/actions'
import { rateLimit } from '@stacksjs/router'
import { evaluateApiaryAndPollinators } from '../../Support/agronomy/apiary-pollinator'
import { evaluateDrainageNitrate } from '../../Support/agronomy/drainage-nitrate'
import { evaluateGreenhouseClimate } from '../../Support/agronomy/greenhouse-vpd'
import { buildHofladenLmivLabel, buildLotRecallManifest } from '../../Support/agronomy/hofladen-recall'
import { evaluateOrganicCertificationAudit } from '../../Support/agronomy/organic-audit'
import { evaluateParametricInsurance } from '../../Support/agronomy/parametric-insurance'
import { parseStrictFiniteNumber } from '../../Support/validation-guards'

function getBody(request: RequestInstance): Record<string, any> {
  return (request as unknown as { jsonBody?: Record<string, any> }).jsonBody ?? {}
}

export const GreenhouseVpdAction = new Action({
  name: 'GreenhouseVpdAction',
  description: 'Evaluate greenhouse VPD, dew-point Botrytis condensation margin, and CO2 enrichment dosing',
  method: 'POST',

  async handle(request: RequestInstance) {
    await rateLimit('agronomy-greenhouse-vpd', 60).per('minute')
    const body = getBody(request)
    const data = evaluateGreenhouseClimate({
      houseName: String(body.houseName ?? 'Glasshouse A'),
      crop: (body.crop ?? 'tomato') as 'tomato' | 'cucumber' | 'strawberry' | 'lettuce' | 'herbs',
      airTempC: Number(body.airTempC ?? 21),
      leafTempC: body.leafTempC !== undefined ? Number(body.leafTempC) : undefined,
      relativeHumidityPct: Number(body.relativeHumidityPct ?? 72),
      co2Ppm: Number(body.co2Ppm ?? 650),
      roofVentOpenPct: Number(body.roofVentOpenPct ?? 10),
    })
    return Response.json({ ok: true, data })
  },
})

export const ApiaryPollinatorAction = new Action({
  name: 'ApiaryPollinatorAction',
  description: 'Evaluate Varroa mite drop threshold, organic treatment window, and 48h beekeeper spray notice',
  method: 'POST',

  async handle(request: RequestInstance) {
    await rateLimit('agronomy-apiary', 60).per('minute')
    const body = getBody(request)
    const data = evaluateApiaryAndPollinators({
      apiaryName: String(body.apiaryName ?? 'Orchard Hedge Apiary'),
      hiveCount: Number(body.hiveCount ?? 12),
      naturalMiteDropPerDay: Number(body.naturalMiteDropPerDay ?? 3),
      monthNumber: Number(body.monthNumber ?? 8),
      nearbySprayScheduledWithin48h: Boolean(body.nearbySprayScheduledWithin48h),
      sprayBeeClass: (body.sprayBeeClass ?? 'B2') as 'B1' | 'B2' | 'B4',
      pollinationFeeEurPerHive: body.pollinationFeeEurPerHive !== undefined ? Number(body.pollinationFeeEurPerHive) : 65,
    })
    return Response.json({ ok: true, data })
  },
})

export const OrganicAuditAction = new Action({
  name: 'OrganicAuditAction',
  description: 'Audit EU Bio-VO 2018/848 conversion timeline, FiBL organic input compliance, and neighbor buffers',
  method: 'POST',

  async handle(request: RequestInstance) {
    await rateLimit('agronomy-organic-audit', 60).per('minute')
    const body = getBody(request)
    // The audit is of the farm's own conversion: its start, crop and buffer are never assumed.
    const missing = ['cropKind', 'conversionStartIso', 'conventionalNeighborBufferM']
      .filter(key => body[key] === undefined || body[key] === null || String(body[key]).trim() === '')
    if (missing.length > 0)
      return Response.json({ ok: false, error: `Required: ${missing.join(', ')}.` }, { status: 422 })
    const data = evaluateOrganicCertificationAudit({
      farmName: String(body.farmName ?? 'Bio-Hofgut'),
      cropKind: body.cropKind as 'arable' | 'perennial_orchard',
      conversionStartIso: String(body.conversionStartIso),
      proposedInputSubstances: Array.isArray(body.proposedInputSubstances) ? body.proposedInputSubstances.map(String) : [],
      conventionalNeighborBufferM: Number(body.conventionalNeighborBufferM),
      parallelConventionalSameCrop: Boolean(body.parallelConventionalSameCrop),
      checkedAtIso: body.checkedAtIso ? String(body.checkedAtIso) : undefined,
    })
    return Response.json({ ok: true, data })
  },
})

export const HofladenRecallAction = new Action({
  name: 'HofladenRecallAction',
  description: 'Build LMIV (EU 1169/2011) 14-allergen product label and 1-click SHA-256 lot recall manifest',
  method: 'POST',

  async handle(request: RequestInstance) {
    await rateLimit('agronomy-hofladen-recall', 60).per('minute')
    const body = getBody(request)
    if (body.mode === 'recall') {
      try {
        const manifest = buildLotRecallManifest({
          lotCode: body.lotCode,
          reason: String(body.reason ?? 'Precautionary recall'),
          orders: body.orders,
        })
        return Response.json({ ok: true, data: manifest })
      }
      catch (error) {
        if (!(error instanceof RangeError))
          throw error
        return Response.json({ ok: false, message: error.message }, { status: 422 })
      }
    }
    const label = buildHofladenLmivLabel({
      productName: String(body.productName ?? ''),
      producerName: String(body.producerName ?? ''),
      lotCode: body.lotCode,
      packedAtIso: String(body.packedAtIso ?? ''),
      shelfLifeDays: body.shelfLifeDays,
      ingredients: body.ingredients,
      allergens: body.allergens as EuAllergen[],
      allergenReviewConfirmed: body.allergenReviewConfirmed === true,
      netWeightGrams: body.netWeightGrams,
      storageTempNote: body.storageTempNote ? String(body.storageTempNote) : undefined,
    })
    return Response.json({ ok: true, data: label })
  },
})

export const DrainageNitrateAction = new Action({
  name: 'DrainageNitrateAction',
  description: 'Evaluate tile-drainage nitrate against EU 50 mg/L directive and controlled-weir retention',
  method: 'POST',

  async handle(request: RequestInstance) {
    await rateLimit('agronomy-drainage-nitrate', 60).per('minute')
    const body = getBody(request)
    const data = evaluateDrainageNitrate({
      fieldName: String(body.fieldName ?? 'Lowland Drain 2'),
      drainageNitrateMgPerL: Number(body.drainageNitrateMgPerL ?? 32),
      autumnResidualNminKgHa: Number(body.autumnResidualNminKgHa ?? 40),
      soilMoistureDeficitMm: Number(body.soilMoistureDeficitMm ?? 20),
      catchCropEstablished: body.catchCropEstablished !== false,
      controlledWeirInstalled: Boolean(body.controlledWeirInstalled),
    })
    return Response.json({ ok: true, data })
  },
})

export const ParametricInsuranceAction = new Action({
  name: 'ParametricInsuranceAction',
  description: 'Monitor seasonal rainfall deficit and flowering heat-days for parametric weather-index payouts',
  method: 'POST',

  async handle(request: RequestInstance) {
    await rateLimit('agronomy-parametric-insurance', 60).per('minute')
    const body = getBody(request)
    // A trigger certificate is only ever written for the policy and weather it is given.
    const fields = ['policyNumber', 'insuredHectares', 'sumInsuredEurPerHa', 'seasonalRainMm', 'baseline30YrRainMm', 'floweringHeatDaysAbove32C']
    const missing = fields.filter(key => body[key] === undefined || body[key] === null || String(body[key]).trim() === '')
    if (missing.length > 0)
      return Response.json({ ok: false, error: `Required: ${missing.join(', ')}.` }, { status: 422 })
    const number = (key: string): number => parseStrictFiniteNumber(body[key]) ?? Number.NaN
    const data = evaluateParametricInsurance({
      policyNumber: String(body.policyNumber),
      insuredHectares: number('insuredHectares'),
      sumInsuredEurPerHa: number('sumInsuredEurPerHa'),
      seasonalRainMm: number('seasonalRainMm'),
      baseline30YrRainMm: number('baseline30YrRainMm'),
      floweringHeatDaysAbove32C: number('floweringHeatDaysAbove32C'),
    })
    if (!data.valid)
      return Response.json({ ok: false, error: data.summary }, { status: 422 })
    return Response.json({ ok: true, data })
  },
})

export default GreenhouseVpdAction
