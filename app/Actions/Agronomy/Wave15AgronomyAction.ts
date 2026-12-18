import { Action } from '@stacksjs/actions'
import { rateLimit } from '@stacksjs/router'
import { evaluateCsaFarmBox } from '../../Support/agronomy/csa-farmbox'
import { evaluateHopsTrellis } from '../../Support/agronomy/hops-trellis'
import { evaluateLandValuation } from '../../Support/agronomy/land-valuation'
import { evaluateRainwaterHarvest } from '../../Support/agronomy/rainwater-harvest'
import { evaluateSugarBeetClamp } from '../../Support/agronomy/sugar-beet-clamp'

function getBody(request: RequestInstance): Record<string, any> {
  return (request as unknown as { jsonBody?: Record<string, any> }).jsonBody ?? {}
}

export const HopsTrellisAction = new Action({
  name: 'HopsTrellisAction',
  description: 'Evaluate hop-garden trellis wind-load safety, Pseudoperonospora humuli mildew, and drift buffer',
  method: 'POST',

  async handle(request: RequestInstance) {
    await rateLimit('agronomy-hops-trellis', 60).per('minute')
    const body = getBody(request)
    const data = evaluateHopsTrellis({
      trellisHeightM: Number(body.trellisHeightM ?? 7),
      canopyWetFromRain: Boolean(body.canopyWetFromRain),
      forecastGustKmh: Number(body.forecastGustKmh ?? 52),
      anchorCableAgeYears: Number(body.anchorCableAgeYears ?? 8),
      meanTempC: Number(body.meanTempC ?? 19),
      leafWetnessHours24h: Number(body.leafWetnessHours24h ?? 9),
      sprayerWindSpeedMs: Number(body.sprayerWindSpeedMs ?? 2.4),
      distanceToWaterOrDwellingM: Number(body.distanceToWaterOrDwellingM ?? 25),
    })
    return Response.json({ ok: true, data })
  },
})

export const SugarBeetClampAction = new Action({
  name: 'SugarBeetClampAction',
  description: 'Evaluate Ruebenmiete beet clamp respiration loss, fleece frost trigger, Cercospora, and truckloads',
  method: 'POST',

  async handle(request: RequestInstance) {
    await rateLimit('agronomy-sugar-beet', 60).per('minute')
    const body = getBody(request)
    const data = evaluateSugarBeetClamp({
      grossBeetTonnes: Number(body.grossBeetTonnes ?? 680),
      dirtTarePct: Number(body.dirtTarePct ?? 9),
      sugarContentPct: Number(body.sugarContentPct ?? 17.8),
      clampCoreTempC: Number(body.clampCoreTempC ?? 6.5),
      forecastMinAirTempC: Number(body.forecastMinAirTempC ?? -1),
      daysInClamp: Number(body.daysInClamp ?? 18),
      fleeceCoverDeployed: Boolean(body.fleeceCoverDeployed),
      cercosporaInfectedLeavesPct: body.cercosporaInfectedLeavesPct !== undefined ? Number(body.cercosporaInfectedLeavesPct) : 2,
      truckPayloadTonnes: body.truckPayloadTonnes !== undefined ? Number(body.truckPayloadTonnes) : 25,
    })
    return Response.json({ ok: true, data })
  },
})

export const RainwaterHarvestAction = new Action({
  name: 'RainwaterHarvestAction',
  description: 'Size roof rainwater harvesting catchment, first-flush diverter, cistern autonomy, and potable savings',
  method: 'POST',

  async handle(request: RequestInstance) {
    await rateLimit('agronomy-rainwater', 60).per('minute')
    const body = getBody(request)
    const data = evaluateRainwaterHarvest({
      roofAreaM2: Number(body.roofAreaM2 ?? 1800),
      roofMaterial: (body.roofMaterial ?? 'metal_or_glass') as 'metal_or_glass' | 'clay_tile' | 'green_roof',
      annualRainfallMm: Number(body.annualRainfallMm ?? 760),
      cisternCapacityM3: Number(body.cisternCapacityM3 ?? 120),
      currentCisternFillM3: Number(body.currentCisternFillM3 ?? 82),
      dailyWaterDemandM3: Number(body.dailyWaterDemandM3 ?? 4.5),
      potableWaterEurPerM3: body.potableWaterEurPerM3 !== undefined ? Number(body.potableWaterEurPerM3) : 2.4,
    })
    return Response.json({ ok: true, data })
  },
})

export const CsaFarmBoxAction = new Action({
  name: 'CsaFarmBoxAction',
  description: 'Balance SoLaWi/CSA farm-box subscriber allocations, cold-pack thermal autonomy, and box unit margin',
  method: 'POST',

  async handle(request: RequestInstance) {
    await rateLimit('agronomy-csa-farmbox', 60).per('minute')
    const body = getBody(request)
    const data = evaluateCsaFarmBox({
      smallBoxSubscribers: Number(body.smallBoxSubscribers ?? 90),
      familyBoxSubscribers: Number(body.familyBoxSubscribers ?? 65),
      smallBoxWeightKg: body.smallBoxWeightKg !== undefined ? Number(body.smallBoxWeightKg) : undefined,
      familyBoxWeightKg: body.familyBoxWeightKg !== undefined ? Number(body.familyBoxWeightKg) : undefined,
      availableHarvestKg: Number(body.availableHarvestKg ?? 1020),
      smallBoxPriceEur: Number(body.smallBoxPriceEur ?? 22),
      familyBoxPriceEur: Number(body.familyBoxPriceEur ?? 36),
      packagingAndDeliveryCostPerBoxEur: Number(body.packagingAndDeliveryCostPerBoxEur ?? 5.5),
      routeDurationHours: Number(body.routeDurationHours ?? 4.5),
      coldPackAutonomyHours: Number(body.coldPackAutonomyHours ?? 6.5),
    })
    return Response.json({ ok: true, data })
  },
})

export const LandValuationAction = new Action({
  name: 'LandValuationAction',
  description: 'Compute German Bodenpunkte agricultural land valuation, Pachtobergrenze rent cap, and cap yield',
  method: 'POST',

  async handle(request: RequestInstance) {
    await rateLimit('agronomy-land-valuation', 60).per('minute')
    const body = getBody(request)
    const data = evaluateLandValuation({
      hectares: Number(body.hectares ?? 18),
      bodenpunkte: Number(body.bodenpunkte ?? 68),
      regionalBodenrichtwertEurPerM2: Number(body.regionalBodenrichtwertEurPerM2 ?? 3.8),
      hasIrrigationRight: Boolean(body.hasIrrigationRight),
      hasAgriPvOrWindPotential: Boolean(body.hasAgriPvOrWindPotential),
      expectedNetContributionMarginEurPerHa: Number(body.expectedNetContributionMarginEurPerHa ?? 1150),
      askingRentEurPerHa: Number(body.askingRentEurPerHa ?? 490),
    })
    return Response.json({ ok: true, data })
  },
})

export default HopsTrellisAction
