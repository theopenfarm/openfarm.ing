import type { PerennialCrop } from '../../Support/agronomy/orchard-frost'
import { Action } from '@stacksjs/actions'
import { rateLimit } from '@stacksjs/router'
import { buildEudrAndCarbonDds } from '../../Support/agronomy/eudr-carbon'
import { evaluateOrchardFrostPlan } from '../../Support/agronomy/orchard-frost'
import { computeVariableSeedingPlan } from '../../Support/agronomy/seeding-rate'
import { evaluateTankMixPlan } from '../../Support/agronomy/tank-mix'
import { listWaterPermits, recordWaterAbstraction } from '../../Support/agronomy/water-permit'
import { farmFor } from '../../Support/dashboard'
import { isSameOriginRequest, sameOriginRejection } from '../../Support/sameOrigin'
import { openFarmProblemResponse } from '../../Support/security/evidence-sanitizer'
import { resolveHoldingApiActor } from '../../Support/session'

const PRIVATE_JSON = { 'Cache-Control': 'private, no-store', 'Vary': 'Cookie, Authorization' }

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
      fieldEmergenceLossPercent: body.fieldEmergenceLossPercent !== undefined ? Number(body.fieldEmergenceLossPercent) : 10,
      seedPriceEurPerKg: body.seedPriceEurPerKg !== undefined ? Number(body.seedPriceEurPerKg) : 0.92,
      zoneMultipliers: Array.isArray(body.zoneMultipliers) ? body.zoneMultipliers : undefined,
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
    const components = Array.isArray(body.components) && body.components.length > 0
      ? body.components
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
    const parcels = Array.isArray(body.parcels) && body.parcels.length > 0
      ? body.parcels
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
    const actor = await resolveHoldingApiActor(request as unknown as { headers: Headers }, 'fmis:read')
    if (!actor)
      return openFarmProblemResponse({ status: 401, code: 'unauthorized', title: 'Authentication required', detail: 'Sign in or pass a scoped fmis:read API key.' })
    const farmId = actor.farmId ?? Number((await farmFor(actor.userId))?.id ?? 1)
    return Response.json({ ok: true, data: { permits: listWaterPermits(farmId) } }, { headers: PRIVATE_JSON })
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
    const actor = await resolveHoldingApiActor(request as unknown as { headers: Headers }, 'fmis:read')
    if (!actor)
      return openFarmProblemResponse({ status: 401, code: 'unauthorized', title: 'Authentication required', detail: 'Sign in or pass a scoped fmis:read API key.' })

    const body = getBody(request)
    const farmId = actor.farmId ?? Number((await farmFor(actor.userId))?.id ?? 1)
    const permitId = String(body.permitId ?? 'WELL-01').trim()
    const res = recordWaterAbstraction({
      farmId,
      permitId,
      sourceName: body.sourceName ? String(body.sourceName) : undefined,
      annualLimitM3: Number(body.annualLimitM3 ?? 25_000),
      addVolumeM3: Number(body.addVolumeM3 ?? 0),
    })
    if (!res.allowed) {
      return openFarmProblemResponse({
        status: 422,
        code: 'water_permit_quota_exceeded',
        title: 'Water abstraction quota exceeded',
        detail: res.reason ?? 'Quota exceeded.',
      })
    }
    return Response.json({ ok: true, data: res.permit }, { status: 201, headers: PRIVATE_JSON })
  },
})

export default SeedingPlanAction
