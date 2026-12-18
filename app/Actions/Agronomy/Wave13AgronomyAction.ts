import { Action } from '@stacksjs/actions'
import { rateLimit } from '@stacksjs/router'
import { evaluateColdStorageTuber } from '../../Support/agronomy/cold-storage-tuber'
import { evaluateCompostAndBiochar } from '../../Support/agronomy/compost-biochar'
import { evaluateFloodHydrology } from '../../Support/agronomy/flood-hydrology'
import { evaluateIrrigationSalinity } from '../../Support/agronomy/irrigation-salinity'
import { evaluateSeedPassport } from '../../Support/agronomy/seed-passport'
import { evaluateSoilCompaction } from '../../Support/agronomy/soil-compaction'

function getBody(request: RequestInstance): Record<string, any> {
  return (request as unknown as { jsonBody?: Record<string, any> }).jsonBody ?? {}
}

export const SoilCompactionAction = new Action({
  name: 'SoilCompactionAction',
  description: 'Evaluate Terranimo-style topsoil contact pressure and 35 cm subsoil compaction risk',
  method: 'POST',

  async handle(request: RequestInstance) {
    await rateLimit('agronomy-soil-compaction', 60).per('minute')
    const body = getBody(request)
    const data = evaluateSoilCompaction({
      wheelLoadKn: Number(body.wheelLoadKn ?? 42),
      tirePressureBar: Number(body.tirePressureBar ?? 1.6),
      tireWidthMm: Number(body.tireWidthMm ?? 650),
      soilTexture: (body.soilTexture ?? 'loam') as 'sand' | 'loam' | 'silt' | 'clay',
      soilMoisturePctFieldCapacity: Number(body.soilMoisturePctFieldCapacity ?? 78),
      passesCount: body.passesCount !== undefined ? Number(body.passesCount) : 1,
    })
    return Response.json({ ok: true, data })
  },
})

export const CompostBiocharAction = new Action({
  name: 'CompostBiocharAction',
  description: 'Verify German BioAbfV compost hygienization and EBC/Puro biochar carbon removal',
  method: 'POST',

  async handle(request: RequestInstance) {
    await rateLimit('agronomy-compost-biochar', 60).per('minute')
    const body = getBody(request)
    const data = evaluateCompostAndBiochar({
      carbonPct: Number(body.carbonPct ?? 36),
      nitrogenPct: Number(body.nitrogenPct ?? 1.3),
      moisturePct: Number(body.moisturePct ?? 55),
      peakCoreTempC: Number(body.peakCoreTempC ?? 62),
      daysAbove55C: Number(body.daysAbove55C ?? 15),
      daysAbove65C: Number(body.daysAbove65C ?? 2),
      biocharDryTonnes: body.biocharDryTonnes !== undefined ? Number(body.biocharDryTonnes) : 0,
      biocharOrganicCarbonPct: body.biocharOrganicCarbonPct !== undefined ? Number(body.biocharOrganicCarbonPct) : 78,
      biocharHToCorgMolarRatio: body.biocharHToCorgMolarRatio !== undefined ? Number(body.biocharHToCorgMolarRatio) : 0.45,
    })
    return Response.json({ ok: true, data })
  },
})

export const ColdStorageTuberAction = new Action({
  name: 'ColdStorageTuberAction',
  description: 'Monitor potato and root-crop CA cold storage for acrylamide sweetening, CO2 blackheart, and dew point',
  method: 'POST',

  async handle(request: RequestInstance) {
    await rateLimit('agronomy-cold-storage', 60).per('minute')
    const body = getBody(request)
    const data = evaluateColdStorageTuber({
      cropUse: (body.cropUse ?? 'processing_chips') as 'table_potato' | 'processing_chips' | 'seed_potato' | 'onion_carrot',
      stage: (body.stage ?? 'holding') as 'curing' | 'cooling_ramp' | 'holding' | 'reconditioning',
      storeTempC: Number(body.storeTempC ?? 8.2),
      coolingRateCPerDay: Number(body.coolingRateCPerDay ?? 0.3),
      relativeHumidityPct: Number(body.relativeHumidityPct ?? 92),
      co2Ppm: Number(body.co2Ppm ?? 1800),
      roofSurfaceTempC: Number(body.roofSurfaceTempC ?? 10.5),
      daysSinceSproutTreatment: Number(body.daysSinceSproutTreatment ?? 14),
    })
    return Response.json({ ok: true, data })
  },
})

export const SeedPassportAction = new Action({
  name: 'SeedPassportAction',
  description: 'Validate EU Reg. 2016/2031 Plant Passport (Part A-D), Nachbau rules, and Pure Live Seed rate',
  method: 'POST',

  async handle(request: RequestInstance) {
    await rateLimit('agronomy-seed-passport', 60).per('minute')
    const body = getBody(request)
    const data = evaluateSeedPassport({
      botanicalName: String(body.botanicalName ?? 'Triticum aestivum'),
      memberStateRegistration: String(body.memberStateRegistration ?? 'DE-BY-10428'),
      traceabilityLotCode: String(body.traceabilityLotCode ?? 'LOT-2026-WW-04'),
      originCountryIso2: String(body.originCountryIso2 ?? 'DE'),
      seedCategory: (body.seedCategory ?? 'z_saatgut') as 'z_saatgut' | 'basis_saatgut' | 'nachbau_farm_saved',
      germinationPct: Number(body.germinationPct ?? 94),
      purityPct: Number(body.purityPct ?? 99),
      nominalTkwGrams: Number(body.nominalTkwGrams ?? 46),
      measuredTkwGrams: Number(body.measuredTkwGrams ?? 48),
      targetPlantsPerM2: Number(body.targetPlantsPerM2 ?? 320),
      quarantinePestFlags: Array.isArray(body.quarantinePestFlags) ? body.quarantinePestFlags.map(String) : [],
      stvNachbauDeclared: Boolean(body.stvNachbauDeclared),
    })
    return Response.json({ ok: true, data })
  },
})

export const FloodHydrologyAction = new Action({
  name: 'FloodHydrologyAction',
  description: 'Compute USDA SCS Curve-Number storm runoff, levee breach ETA, and floodplain herd evacuation alert',
  method: 'POST',

  async handle(request: RequestInstance) {
    await rateLimit('agronomy-flood-hydrology', 60).per('minute')
    const body = getBody(request)
    const data = evaluateFloodHydrology({
      catchmentHectares: Number(body.catchmentHectares ?? 85),
      forecastRainfallMm24h: Number(body.forecastRainfallMm24h ?? 48),
      soilGroup: (body.soilGroup ?? 'C') as 'A' | 'B' | 'C' | 'D',
      antecedentMoisture: (body.antecedentMoisture ?? 'AMC_II_NORMAL') as 'AMC_I_DRY' | 'AMC_II_NORMAL' | 'AMC_III_WET',
      riverGaugeCm: Number(body.riverGaugeCm ?? 410),
      leveeCrestCm: Number(body.leveeCrestCm ?? 500),
      riverRiseCmPerHour: Number(body.riverRiseCmPerHour ?? 6),
      livestockPresentInFloodplain: Boolean(body.livestockPresentInFloodplain),
      polderPumpsOnline: Number(body.polderPumpsOnline ?? 2),
      polderPumpsRequired: Number(body.polderPumpsRequired ?? 2),
    })
    return Response.json({ ok: true, data })
  },
})

export const IrrigationSalinityAction = new Action({
  name: 'IrrigationSalinityAction',
  description: 'Compute FAO-29 Sodium Adsorption Ratio (SAR), leaching fraction, and drip-emitter fouling hazard',
  method: 'POST',

  async handle(request: RequestInstance) {
    await rateLimit('agronomy-irrigation-salinity', 60).per('minute')
    const body = getBody(request)
    const data = evaluateIrrigationSalinity({
      ecwDsPerM: Number(body.ecwDsPerM ?? 1.1),
      naMeqPerL: Number(body.naMeqPerL ?? 5.5),
      caMeqPerL: Number(body.caMeqPerL ?? 3.2),
      mgMeqPerL: Number(body.mgMeqPerL ?? 1.8),
      cropThresholdEceDsPerM: Number(body.cropThresholdEceDsPerM ?? 2.5),
      waterPh: Number(body.waterPh ?? 7.4),
      ironMgPerL: Number(body.ironMgPerL ?? 0.4),
      bicarbonateMeqPerL: Number(body.bicarbonateMeqPerL ?? 2.1),
      suspendedSolidsMgPerL: Number(body.suspendedSolidsMgPerL ?? 35),
    })
    return Response.json({ ok: true, data })
  },
})

export default SoilCompactionAction
