import type { PerennialCrop } from '../../Support/agronomy/orchard-frost'
import { Action } from '@stacksjs/actions'
import { rateLimit } from '@stacksjs/router'
import { buildEudrAndCarbonDds } from '../../Support/agronomy/eudr-carbon'
import { evaluateOrchardFrostPlan } from '../../Support/agronomy/orchard-frost'
import { computeVariableSeedingPlan } from '../../Support/agronomy/seeding-rate'
import { evaluateTankMixPlan } from '../../Support/agronomy/tank-mix'
import { listWaterPermits, recordWaterAbstraction, registerWaterPermit } from '../../Support/agronomy/water-permit'
import { isSameOriginRequest, sameOriginRejection } from '../../Support/sameOrigin'
import { openFarmProblemResponse } from '../../Support/security/evidence-sanitizer'
import { requireScopedHolding } from '../../Support/session'

function getBody(request: RequestInstance): Record<string, any> {
  return (request as unknown as { jsonBody?: Record<string, any> }).jsonBody ?? {}
}

export const SeedingPlanAction = new Action({
  name: 'SeedingPlanAction',
  description: 'Calculate TKG variable-rate seeding kg/ha, bags, and multi-zone seed plan',
  method: 'POST',

  async handle(request: RequestInstance) {
    await rateLimit('agronomy-seeding', 60).per('minute')
    const body = getBody(request)
    const data = computeVariableSeedingPlan({
      crop: String(body.crop ?? 'Winter Wheat'),
      fieldHectares: Number(body.fieldHectares ?? 28),
      targetPlantsPerM2: Number(body.targetPlantsPerM2 ?? 320),
      thousandGrainWeightG: Number(body.thousandGrainWeightG ?? 46),
      germinationPercent: body.germinationPercent !== undefined ? Number(body.germinationPercent) : 94,
      purityPercent: body.purityPercent !== undefined ? Number(body.purityPercent) : undefined,
      fieldEmergenceLossPercent: body.fieldEmergenceLossPercent !== undefined ? Number(body.fieldEmergenceLossPercent) : 10,
      seedPriceEurPerKg: body.seedPriceEurPerKg !== undefined ? Number(body.seedPriceEurPerKg) : 0.92,
      bagSizeKg: body.bagSizeKg !== undefined ? Number(body.bagSizeKg) : undefined,
      zoneMultipliers: Array.isArray(body.zoneMultipliers) ? body.zoneMultipliers.slice(0, 100) : undefined,
    })
    return Response.json({ ok: true, data })
  },
})

export const TankMixAction = new Action({
  name: 'TankMixAction',
  description: 'Verify chemical tank-mix compatibility, WALES order, water conditioning, and JKI anti-drift nozzles',
  method: 'POST',

  async handle(request: RequestInstance) {
    await rateLimit('agronomy-tank-mix', 60).per('minute')
    const body = getBody(request)
    if (Array.isArray(body.components) && body.components.length === 0) {
      return openFarmProblemResponse({ status: 422, code: 'empty_components', title: 'Empty tank-mix components', detail: 'Provide at least one tank-mix component.' })
    }
    const components = Array.isArray(body.components)
      ? body.components.slice(0, 64)
      : [{ productName: 'Glyphosate 360', formulation: 'SL', chemicalFamily: 'glyphosate', ratePerHa: 3.0, unit: 'L' }]
    const data = evaluateTankMixPlan({
      waterVolumeLHa: Number(body.waterVolumeLHa ?? 200),
      waterPh: Number(body.waterPh ?? 7.4),
      waterHardnessDh: Number(body.waterHardnessDh ?? 16),
      requiredDriftReductionPct: (Number(body.requiredDriftReductionPct ?? 90) as 0 | 50 | 75 | 90),
      components,
    })
    return Response.json({ ok: true, data })
  },
})

export const EudrCarbonAction = new Action({
  name: 'EudrCarbonAction',
  description: 'Generate SHA-256 sealed EU EUDR 2023/1115 geolocation DDS and soil carbon credit estimate',
  method: 'POST',

  async handle(request: RequestInstance) {
    await rateLimit('agronomy-eudr-carbon', 40).per('minute')
    const body = getBody(request)
    if (Array.isArray(body.parcels) && body.parcels.length === 0) {
      return openFarmProblemResponse({ status: 422, code: 'empty_parcels', title: 'Empty EUDR parcels list', detail: 'Provide at least one parcel for an EUDR due-diligence statement.' })
    }
    const parcels = Array.isArray(body.parcels)
      ? body.parcels.slice(0, 200)
      : [{
          parcelId: 'P-01',
          commodity: 'cattle_beef',
          areaHectares: 35,
          centroidLat: 48.621,
          centroidLon: 12.184,
          landUsePriorTo2020Dec31: 'permanent_grassland',
          noTillAdopted: true,
          coverCropAdopted: true,
        }]
    const data = buildEudrAndCarbonDds({
      farmName: String(body.farmName ?? 'Open Farming Holding'),
      carbonPriceEurPerTonne: body.carbonPriceEurPerTonne !== undefined ? Number(body.carbonPriceEurPerTonne) : 68,
      parcels,
    })
    return Response.json({ ok: true, data })
  },
})

export const OrchardFrostAction = new Action({
  name: 'OrchardFrostAction',
  description: 'Evaluate winter chill accumulation and size spring late-frost protection (drone mixing, sprinklers, candles)',
  method: 'POST',

  async handle(request: RequestInstance) {
    await rateLimit('agronomy-orchard-frost', 60).per('minute')
    const body = getBody(request)
    const data = evaluateOrchardFrostPlan({
      crop: (body.crop ?? 'apple') as PerennialCrop,
      hectares: Number(body.hectares ?? 8),
      accumulatedChillHoursBelow7C: Number(body.accumulatedChillHoursBelow7C ?? 840),
      bloomStage: (body.bloomStage ?? 'full_bloom') as 'dormant' | 'green_tip' | 'full_bloom' | 'fruitlet',
      forecastMinTempC: Number(body.forecastMinTempC ?? -2.2),
      inversionTempAt15mC: Number(body.inversionTempAt15mC ?? 1.4),
      frostDurationHours: Number(body.frostDurationHours ?? 5),
      overheadSprinklerAvailable: Boolean(body.overheadSprinklerAvailable),
    })
    return Response.json({ ok: true, data })
  },
})

export const WaterPermitListAction = new Action({
  name: 'WaterPermitListAction',
  description: 'List seasonal Wasserrechtliche Erlaubnis water-abstraction permit utilization',
  method: 'GET',

  async handle(request: RequestInstance) {
    await rateLimit('agronomy-water-permit-list', 60).per('minute')
    const scoped = await requireScopedHolding(request as unknown as { headers: Headers }, 'fmis:read', { problemJson: true })
    if (!scoped.ok)
      return scoped.response
    return Response.json({ ok: true, data: { permits: listWaterPermits(scoped.farmId) } }, { headers: scoped.headers })
  },
})

export const WaterPermitRecordAction = new Action({
  name: 'WaterPermitRecordAction',
  description: 'Log irrigation pump abstraction volume against Wasserrechtliche Erlaubnis permit quota',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()
    await rateLimit('agronomy-water-permit-record', 40).per('minute')
    const scoped = await requireScopedHolding(request as unknown as { headers: Headers }, 'fmis:write', { problemJson: true })
    if (!scoped.ok)
      return scoped.response

    const body = getBody(request)
    const scope = { farmId: scoped.farmId, permitId: body.permitId, seasonYear: body.seasonYear }
    let res
    try {
      if (body.intent === 'register' || body.intent === 'amend') {
        const data = registerWaterPermit({ ...scope, sourceName: body.sourceName, annualLimitM3: body.annualLimitM3, amend: body.intent === 'amend' })
        return Response.json({ ok: true, data }, { status: 201, headers: scoped.headers })
      }
      if (body.annualLimitM3 != null || scope.seasonYear !== new Date().getUTCFullYear())
        throw new RangeError('Submit current-season meter readings separately from permit changes.')
      res = recordWaterAbstraction({ ...scope, eventId: body.eventId, addVolumeM3: body.addVolumeM3 })
    }
    catch (error) {
      if (!(error instanceof RangeError))
        throw error
      return openFarmProblemResponse({ status: 422, code: 'invalid_water_record', title: 'Invalid permit or reading', detail: error.message })
    }
    if (!res.allowed) {
      return openFarmProblemResponse({
        status: 422,
        code: 'water_permit_quota_exceeded',
        title: 'Water abstraction quota exceeded',
        detail: res.reason ?? 'Quota exceeded.',
      })
    }
    return Response.json({ ok: true, data: res.permit }, { status: 201, headers: scoped.headers })
  },
})

export default SeedingPlanAction
