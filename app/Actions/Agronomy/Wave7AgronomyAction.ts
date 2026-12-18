import { Action } from '@stacksjs/actions'
import { rateLimit } from '@stacksjs/router'
import { evaluateCropDiseaseRisk } from '../../Support/agronomy/disease-models'
import { computeSoilWaterBalance } from '../../Support/agronomy/evapotranspiration'
import { estimateGapEcoSchemeSubsidies } from '../../Support/agronomy/gap-subsidy'
import { computeFieldGrossMargin } from '../../Support/agronomy/gross-margin'

export const GrossMarginAction = new Action({
  name: 'GrossMarginAction',
  description: 'Compare conventional blanket vs. Open Farming spot-targeted gross margin (Deckungsbeitrag EUR/ha)',
  method: 'POST',

  async handle(request: RequestInstance) {
    await rateLimit('agronomy-gross-margin', 60).per('minute')
    const body = (request as unknown as { jsonBody?: Record<string, any> }).jsonBody ?? {}
    const hectares = Number(body.hectares ?? request.get('hectares') ?? 0)
    if (!Number.isFinite(hectares) || hectares <= 0)
      return Response.json({ ok: false, message: 'Provide positive hectares.' }, { status: 422 })

    if ((body.targetedAreaShare != null && !(body.targetedAreaShare >= 0 && body.targetedAreaShare <= 1))
      || (body.expectedYieldUpliftPercent != null && !(Number.isFinite(Number(body.expectedYieldUpliftPercent)) && body.expectedYieldUpliftPercent >= -100)))
      return Response.json({ ok: false, message: 'Invalid coverage or yield change.' }, { status: 422 })
    const data = computeFieldGrossMargin({
      crop: String(body.crop ?? 'Winter wheat'),
      hectares,
      expectedYieldTonnesHa: Number(body.expectedYieldTonnesHa ?? 8.2),
      marketPriceEurPerTonne: Number(body.marketPriceEurPerTonne ?? 215),
      seedCostEurHa: Number(body.seedCostEurHa ?? 95),
      blanketFertiliserEurHa: Number(body.blanketFertiliserEurHa ?? 240),
      blanketPlantProtectionEurHa: Number(body.blanketPlantProtectionEurHa ?? 165),
      blanketMachineryFuelEurHa: Number(body.blanketMachineryFuelEurHa ?? 140),
      targetedAreaShare: body.targetedAreaShare !== undefined ? Number(body.targetedAreaShare) : undefined,
      droneServiceCostEurHa: body.droneServiceCostEurHa !== undefined ? Number(body.droneServiceCostEurHa) : undefined,
      expectedYieldUpliftPercent: body.expectedYieldUpliftPercent !== undefined ? Number(body.expectedYieldUpliftPercent) : undefined,
    })
    return Response.json({ ok: true, data })
  },
})

export const GapSubsidyAction = new Action({
  name: 'GapSubsidyAction',
  description: 'Estimate annual EU CAP / German GAP Oeko-Regelungen eco-scheme subsidies',
  method: 'POST',

  async handle(request: RequestInstance) {
    await rateLimit('agronomy-gap-subsidy', 60).per('minute')
    const body = (request as unknown as { jsonBody?: Record<string, any> }).jsonBody ?? {}
    const arableHectares = Number(body.arableHectares ?? request.get('arable_hectares') ?? 0)
    if (!Number.isFinite(arableHectares) || arableHectares < 0)
      return Response.json({ ok: false, message: 'Provide non-negative arableHectares.' }, { status: 422 })

    const data = estimateGapEcoSchemeSubsidies({
      farmName: String(body.farmName ?? 'Open Farming Holding'),
      arableHectares,
      nonProductiveStripHectares: Number(body.nonProductiveStripHectares ?? 0),
      diverseCropRotationEligible: Boolean(body.diverseCropRotationEligible),
      extensiveGrasslandHectares: Number(body.extensiveGrasslandHectares ?? 0),
      chemicalFreeArableHectares: Number(body.chemicalFreeArableHectares ?? 0),
      agroforestryHectares: Number(body.agroforestryHectares ?? 0),
    })
    return Response.json({ ok: true, data })
  },
})

export const DiseaseRiskAction = new Action({
  name: 'DiseaseRiskAction',
  description: 'Evaluate weather-driven Septoria, Fusarium, Phytophthora, and Rapsglanzkaefer pressure',
  method: 'POST',

  async handle(request: RequestInstance) {
    await rateLimit('agronomy-disease-risk', 60).per('minute')
    const body = (request as unknown as { jsonBody?: Record<string, any> }).jsonBody ?? {}
    const data = evaluateCropDiseaseRisk({
      crop: (body.crop ?? 'winter_wheat') as any,
      bbchStage: Number(body.bbchStage ?? 65),
      avgTempC: Number(body.avgTempC ?? 18),
      relativeHumidityPercent: Number(body.relativeHumidityPercent ?? 82),
      rainfall48hMm: Number(body.rainfall48hMm ?? 10),
      leafWetnessHours48h: Number(body.leafWetnessHours48h ?? 18),
    })
    return Response.json({ ok: true, data })
  },
})

export const WaterBalanceAction = new Action({
  name: 'WaterBalanceAction',
  description: 'Compute FAO-56 Hargreaves ET0 and soil nFK deficit irrigation schedule',
  method: 'POST',

  async handle(request: RequestInstance) {
    await rateLimit('agronomy-water-balance', 60).per('minute')
    const body = (request as unknown as { jsonBody?: Record<string, any> }).jsonBody ?? {}
    const data = computeSoilWaterBalance({
      crop: (body.crop ?? 'potato') as any,
      bbchStage: Number(body.bbchStage ?? 55),
      tMinC: Number(body.tMinC ?? 12),
      tMaxC: Number(body.tMaxC ?? 27),
      extraterrestrialRadiationMmDay: body.extraterrestrialRadiationMmDay !== undefined ? Number(body.extraterrestrialRadiationMmDay) : undefined,
      effectiveRainfallMm7d: Number(body.effectiveRainfallMm7d ?? 4),
      soilAvailableWaterCapacityMm: Number(body.soilAvailableWaterCapacityMm ?? 120),
      currentSoilWaterPercentNfk: Number(body.currentSoilWaterPercentNfk ?? 54),
    })
    return Response.json({ ok: true, data })
  },
})

export default GrossMarginAction
