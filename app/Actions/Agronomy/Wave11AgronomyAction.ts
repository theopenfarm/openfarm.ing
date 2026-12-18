import type { EuAllergen } from '../../Support/agronomy/hofladen-recall'
import { Action } from '@stacksjs/actions'
import { rateLimit } from '@stacksjs/router'
import { evaluateApiaryAndPollinators } from '../../Support/agronomy/apiary-pollinator'
import { evaluateDrainageNitrate } from '../../Support/agronomy/drainage-nitrate'
import { evaluateGreenhouseClimate } from '../../Support/agronomy/greenhouse-vpd'
import { buildHofladenLmivLabel, buildLotRecallManifest } from '../../Support/agronomy/hofladen-recall'
import { evaluateOrganicCertificationAudit } from '../../Support/agronomy/organic-audit'
import { evaluateParametricInsurance } from '../../Support/agronomy/parametric-insurance'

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
    const data = evaluateOrganicCertificationAudit({
      farmName: String(body.farmName ?? 'Bio-Hofgut'),
      cropKind: (body.cropKind ?? 'arable') as 'arable' | 'perennial_orchard',
      conversionStartIso: String(body.conversionStartIso ?? '2024-01-01T00:00:00Z'),
      proposedInputSubstances: Array.isArray(body.proposedInputSubstances) ? body.proposedInputSubstances.map(String) : ['neem_extract'],
      conventionalNeighborBufferM: Number(body.conventionalNeighborBufferM ?? 8),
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
      const manifest = buildLotRecallManifest({
        lotCode: String(body.lotCode ?? 'LOT-2026-01'),
        reason: String(body.reason ?? 'Precautionary allergen/quality recall'),
        orders: Array.isArray(body.orders) ? body.orders.slice(0, 500) : [],
      })
      return Response.json({ ok: true, data: manifest })
    }
    const label = buildHofladenLmivLabel({
      productName: String(body.productName ?? 'Farmhouse Spelt Bread'),
      producerName: String(body.producerName ?? 'Hofgut Lindenbach'),
      lotCode: String(body.lotCode ?? 'LOT-2026-01'),
      packedAtIso: String(body.packedAtIso ?? new Date().toISOString()),
      shelfLifeDays: Number(body.shelfLifeDays ?? 7),
      ingredients: Array.isArray(body.ingredients) ? body.ingredients.slice(0, 100).map(String) : ['Spelt flour (gluten)', 'Water', 'Sea salt'],
      allergens: (Array.isArray(body.allergens) ? body.allergens.slice(0, 30) : ['gluten']) as EuAllergen[],
      netWeightGrams: Number(body.netWeightGrams ?? 750),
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
    const data = evaluateParametricInsurance({
      policyNumber: String(body.policyNumber ?? 'WIX-2026-001'),
      insuredHectares: Number(body.insuredHectares ?? 120),
      sumInsuredEurPerHa: Number(body.sumInsuredEurPerHa ?? 900),
      seasonalRainMm: Number(body.seasonalRainMm ?? 130),
      baseline30YrRainMm: Number(body.baseline30YrRainMm ?? 240),
      floweringHeatDaysAbove32C: Number(body.floweringHeatDaysAbove32C ?? 4),
    })
    return Response.json({ ok: true, data })
  },
})

export default GreenhouseVpdAction
