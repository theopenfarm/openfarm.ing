import { Action } from '@stacksjs/actions'
import { rateLimit } from '@stacksjs/router'
import { evaluateColdChainReefer } from '../../Support/agronomy/cold-chain-reefer'
import { evaluateCoverCropBiology } from '../../Support/agronomy/cover-crop-biology'
import { evaluateDecarbonizationScope3 } from '../../Support/agronomy/decarbonization-scope3'
import { evaluateGrainHedging } from '../../Support/agronomy/grain-hedging'
import { evaluateMycotoxinGuard } from '../../Support/agronomy/mycotoxin-guard'
import { evaluateWeedThreshold } from '../../Support/agronomy/weed-threshold'

function getBody(request: RequestInstance): Record<string, any> {
  return (request as unknown as { jsonBody?: Record<string, any> }).jsonBody ?? {}
}

export const DecarbonizationScope3Action = new Action({
  name: 'DecarbonizationScope3Action',
  description: 'Compute GHG Protocol Scope 1/2/3 farm-gate carbon intensity and HVO100/electric tractor savings',
  method: 'POST',

  async handle(request: RequestInstance) {
    await rateLimit('agronomy-decarb-scope3', 60).per('minute')
    const body = getBody(request)
    const data = evaluateDecarbonizationScope3({
      commodity: (body.commodity ?? 'wheat_tonnes') as 'wheat_tonnes' | 'fpcm_milk_tonnes' | 'rapeseed_tonnes',
      annualOutputTonnes: Number(body.annualOutputTonnes ?? 850),
      dieselLitersPerYear: Number(body.dieselLitersPerYear ?? 28_000),
      hvo100SharePct: Number(body.hvo100SharePct ?? 50),
      electricTractorKwhPerYear: Number(body.electricTractorKwhPerYear ?? 12_000),
      gridEmissionFactorGCo2PerKwh: Number(body.gridEmissionFactorGCo2PerKwh ?? 180),
      syntheticNitrogenKgPerYear: Number(body.syntheticNitrogenKgPerYear ?? 18_000),
      entericMethaneTonnesCo2e: Number(body.entericMethaneTonnesCo2e ?? 0),
      purchasedFeedScope3TonnesCo2e: Number(body.purchasedFeedScope3TonnesCo2e ?? 0),
      processorBonusEurPerTonne: body.processorBonusEurPerTonne !== undefined ? Number(body.processorBonusEurPerTonne) : 14,
    })
    return Response.json({ ok: true, data })
  },
})

export const ColdChainReeferAction = new Action({
  name: 'ColdChainReeferAction',
  description: 'Evaluate EN 12830 reefer cold-chain excursions, Arrhenius Mean Kinetic Temperature, and HACCP quarantine',
  method: 'POST',

  async handle(request: RequestInstance) {
    await rateLimit('agronomy-cold-chain', 60).per('minute')
    const body = getBody(request)
    const data = evaluateColdChainReefer({
      product: (body.product ?? 'raw_milk') as 'raw_milk' | 'fresh_meat' | 'frozen_produce' | 'soft_fruit_asparagus',
      tempSamplesC: Array.isArray(body.tempSamplesC) ? body.tempSamplesC.slice(0, 10_000).map(Number) : [3.8, 4.1, 4.4],
      sampleIntervalMinutes: Number(body.sampleIntervalMinutes ?? 15),
    })
    return Response.json({ ok: true, data })
  },
})

export const MycotoxinGuardAction = new Action({
  name: 'MycotoxinGuardAction',
  description: 'Audit grain DON/ZEA/OTA and ergot sclerotia against EU Reg. 2023/915 and pre-harvest Fusarium risk',
  method: 'POST',

  async handle(request: RequestInstance) {
    await rateLimit('agronomy-mycotoxin', 60).per('minute')
    const body = getBody(request)
    const data = evaluateMycotoxinGuard({
      commodity: (body.commodity ?? 'milling_wheat') as 'milling_wheat' | 'durum_wheat' | 'oats' | 'durum_oats' | 'maize' | 'rye',
      precedingCropIsMaize: Boolean(body.precedingCropIsMaize),
      noTillResidueOnSurface: Boolean(body.noTillResidueOnSurface),
      floweringRainfallMm: Number(body.floweringRainfallMm ?? 18),
      measuredDonUgPerKg: body.measuredDonUgPerKg !== undefined ? Number(body.measuredDonUgPerKg) : undefined,
      measuredZeaUgPerKg: body.measuredZeaUgPerKg !== undefined ? Number(body.measuredZeaUgPerKg) : undefined,
      measuredOtaUgPerKg: body.measuredOtaUgPerKg !== undefined ? Number(body.measuredOtaUgPerKg) : undefined,
      ergotSclerotiaGramsPerKg: body.ergotSclerotiaGramsPerKg !== undefined ? Number(body.ergotSclerotiaGramsPerKg) : undefined,
    })
    return Response.json({ ok: true, data })
  },
})

export const WeedThresholdAction = new Action({
  name: 'WeedThresholdAction',
  description: 'Compute Cousens hyperbolic IPM weed-damage threshold and mechanical vs. spot-spray strategy',
  method: 'POST',

  async handle(request: RequestInstance) {
    await rateLimit('agronomy-weed-threshold', 60).per('minute')
    const body = getBody(request)
    const data = evaluateWeedThreshold({
      species: (body.species ?? 'blackgrass_alopecurus') as 'blackgrass_alopecurus' | 'cleavers_galium' | 'chamomile' | 'wild_oat',
      weedDensityPlantsPerM2: Number(body.weedDensityPlantsPerM2 ?? 28),
      cropYieldPotentialTonnesPerHa: Number(body.cropYieldPotentialTonnesPerHa ?? 8.2),
      grainPriceEurPerTonne: Number(body.grainPriceEurPerTonne ?? 225),
      cropBbchStage: Number(body.cropBbchStage ?? 25),
      herbicideResistanceSuspected: Boolean(body.herbicideResistanceSuspected),
      broadcastCostEurPerHa: Number(body.broadcastCostEurPerHa ?? 78),
      mechanicalHoeCostEurPerHa: Number(body.mechanicalHoeCostEurPerHa ?? 44),
      spotSprayCoveragePct: Number(body.spotSprayCoveragePct ?? 28),
    })
    return Response.json({ ok: true, data })
  },
})

export const CoverCropBiologyAction = new Action({
  name: 'CoverCropBiologyAction',
  description: 'Estimate cover-crop biological N-fixation, nitrate catch uptake, EU GAEC 6 compliance, and soil biology',
  method: 'POST',

  async handle(request: RequestInstance) {
    await rateLimit('agronomy-cover-crop', 60).per('minute')
    const body = getBody(request)
    const data = evaluateCoverCropBiology({
      legumeSharePct: Number(body.legumeSharePct ?? 35),
      biomassDryMatterTonnesPerHa: Number(body.biomassDryMatterTonnesPerHa ?? 3.6),
      sowingDateIso: String(body.sowingDateIso ?? '2026-08-25'),
      terminationDateIso: String(body.terminationDateIso ?? '2027-02-20'),
      winterMinTempC: Number(body.winterMinTempC ?? -8),
      frostSensitiveMix: body.frostSensitiveMix !== false,
      earthwormsPerM2: Number(body.earthwormsPerM2 ?? 95),
      soilOrganicMatterPct: Number(body.soilOrganicMatterPct ?? 2.8),
    })
    return Response.json({ ok: true, data })
  },
})

export const GrainHedgingAction = new Action({
  name: 'GrainHedgingAction',
  description: 'Evaluate MATIF/Euronext forward-contract margin, pre-harvest washout risk, and liquidity buffer',
  method: 'POST',

  async handle(request: RequestInstance) {
    await rateLimit('agronomy-grain-hedging', 60).per('minute')
    const body = getBody(request)
    const data = evaluateGrainHedging({
      commodity: (body.commodity ?? 'milling_wheat') as 'milling_wheat' | 'rapeseed' | 'feed_barley' | 'corn',
      expectedHarvestTonnes: Number(body.expectedHarvestTonnes ?? 600),
      alreadyForwardSoldTonnes: Number(body.alreadyForwardSoldTonnes ?? 150),
      proposedNewSaleTonnes: Number(body.proposedNewSaleTonnes ?? 150),
      matifFuturesEurPerTonne: Number(body.matifFuturesEurPerTonne ?? 242),
      regionalBasisEurPerTonne: Number(body.regionalBasisEurPerTonne ?? -12),
      breakEvenCostEurPerTonne: Number(body.breakEvenCostEurPerTonne ?? 198),
      isPreHarvest: body.isPreHarvest !== false,
      initialMarginPct: body.initialMarginPct !== undefined ? Number(body.initialMarginPct) : 12,
    })
    return Response.json({ ok: true, data })
  },
})

export default DecarbonizationScope3Action
