import type { SeedPotatoCategory } from '../../Support/agronomy/seed-potato-virus'
import type { SoilTextureClass } from '../../Support/agronomy/soil-sensor-cal'
import { Action } from '@stacksjs/actions'
import { rateLimit } from '@stacksjs/router'
import { evaluateGrainBakingQuality } from '../../Support/agronomy/grain-baking-quality'
import { evaluatePomeFruitStreif } from '../../Support/agronomy/pome-fruit-streif'
import { evaluateSeedPotatoVirus } from '../../Support/agronomy/seed-potato-virus'
import { evaluateSoilSensorCalibration } from '../../Support/agronomy/soil-sensor-cal'

function getBody(request: RequestInstance): Record<string, any> {
  return (request as unknown as { jsonBody?: Record<string, any> }).jsonBody ?? {}
}

export const SoilSensorCalAction = new Action({
  name: 'SoilSensorCalAction',
  description: 'Calibrate TDR/capacitance soil-moisture probes via Topp dielectric equation, detect faults, and compute PAW%',
  method: 'POST',

  async handle(request: RequestInstance) {
    await rateLimit('agronomy-soil-sensor-cal', 60).per('minute')
    const body = getBody(request)
    const data = evaluateSoilSensorCalibration({
      probeId: String(body.probeId ?? 'probe-north-1'),
      dielectricPermittivity: Number(body.dielectricPermittivity ?? 13.5),
      soilTempC: Number(body.soilTempC ?? 14.2),
      bulkEcDsM: Number(body.bulkEcDsM ?? 0.9),
      texture: (body.texture ?? 'loam') as SoilTextureClass,
      consecutiveIdenticalReadings: body.consecutiveIdenticalReadings !== undefined ? Number(body.consecutiveIdenticalReadings) : 1,
    })
    return Response.json({ ok: true, data })
  },
})

export const PomeFruitStreifAction = new Action({
  name: 'PomeFruitStreifAction',
  description: 'Compute apple/pear Streif Ripeness Index, bitter-pit (Stippe) risk, and Mills Table apple scab warning',
  method: 'POST',

  async handle(request: RequestInstance) {
    await rateLimit('agronomy-pome-fruit', 60).per('minute')
    const body = getBody(request)
    const data = evaluatePomeFruitStreif({
      orchardBlock: String(body.orchardBlock ?? 'Block-Elstar-01'),
      cultivar: String(body.cultivar ?? 'Elstar'),
      firmnessKgCm2: Number(body.firmnessKgCm2 ?? 7.4),
      solubleSolidsBrix: Number(body.solubleSolidsBrix ?? 12.6),
      starchIndex1To10: Number(body.starchIndex1To10 ?? 5.5),
      fruitPotassiumMg100g: Number(body.fruitPotassiumMg100g ?? 115),
      fruitMagnesiumMg100g: Number(body.fruitMagnesiumMg100g ?? 5.5),
      fruitCalciumMg100g: Number(body.fruitCalciumMg100g ?? 5.8),
      leafWetnessHours: Number(body.leafWetnessHours ?? 6),
      meanWetTempC: Number(body.meanWetTempC ?? 15),
    })
    return Response.json({ ok: true, data })
  },
})

export const SeedPotatoVirusAction = new Action({
  name: 'SeedPotatoVirusAction',
  description: 'Evaluate Myzus persicae aphid vector pressure, PVY isolation distance, and SaatkartoffelV haulm-kill trigger',
  method: 'POST',

  async handle(request: RequestInstance) {
    await rateLimit('agronomy-seed-potato', 60).per('minute')
    const body = getBody(request)
    const data = evaluateSeedPotatoVirus({
      parcelName: String(body.parcelName ?? 'Seed-Plot-A'),
      category: (body.category ?? 'E') as SeedPotatoCategory,
      myzusPersicaePerYellowTrap: Number(body.myzusPersicaePerYellowTrap ?? 3),
      cumulativeVectorIndex: Number(body.cumulativeVectorIndex ?? 22),
      isolationDistanceToWareMeters: Number(body.isolationDistanceToWareMeters ?? 200),
      daysUntilHaulmKillDeadline: Number(body.daysUntilHaulmKillDeadline ?? 10),
      roguingCompleted: body.roguingCompleted !== undefined ? Boolean(body.roguingCompleted) : true,
    })
    return Response.json({ ok: true, data })
  },
})

export const GrainBakingQualityAction = new Action({
  name: 'GrainBakingQualityAction',
  description: 'Classify German milling wheat grade (E/A/B/C/Feed), check Hagberg Falling Number, and compute net EUR/t value',
  method: 'POST',

  async handle(request: RequestInstance) {
    await rateLimit('agronomy-grain-quality', 60).per('minute')
    const body = getBody(request)
    const data = evaluateGrainBakingQuality({
      lotId: String(body.lotId ?? 'LOT-WHEAT-2026-01'),
      crudeProteinPct: Number(body.crudeProteinPct ?? 13.4),
      hagbergFallingNumberSec: Number(body.hagbergFallingNumberSec ?? 275),
      zelenySedimentationMl: Number(body.zelenySedimentationMl ?? 41),
      hectoliterWeightKgHl: Number(body.hectoliterWeightKgHl ?? 78.5),
      moisturePct: Number(body.moisturePct ?? 14.2),
      baseMarketPriceEurPerTonne: Number(body.baseMarketPriceEurPerTonne ?? 225),
      tonnes: Number(body.tonnes ?? 180),
    })
    return Response.json({ ok: true, data })
  },
})

export default SoilSensorCalAction
