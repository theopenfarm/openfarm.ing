import type { CopperCertificationScheme } from '../../Support/agronomy/copper-fungicide-cap'
import { Action } from '@stacksjs/actions'
import { rateLimit } from '@stacksjs/router'
import { evaluateCopperFungicideCap } from '../../Support/agronomy/copper-fungicide-cap'
import { evaluateSiloCo2Aeration } from '../../Support/agronomy/silo-co2-aeration'
import { evaluateSprayerWashpadPhytobac } from '../../Support/agronomy/sprayer-washpad-phytobac'

function getBody(request: RequestInstance): Record<string, any> {
  return (request as unknown as { jsonBody?: Record<string, any> }).jsonBody ?? {}
}

export const CopperFungicideCapAction = new Action({
  name: 'CopperFungicideCapAction',
  description: 'Track metallic copper fungicide applications against EU Reg. 2018/1981 7-year and organic annual caps',
  method: 'POST',

  async handle(request: RequestInstance) {
    await rateLimit('agronomy-copper-cap', 60).per('minute')
    const body = getBody(request)
    const data = evaluateCopperFungicideCap({
      parcelName: String(body.parcelName ?? 'Riesling-Steillage-1'),
      crop: (body.crop ?? 'vineyard') as 'vineyard' | 'orchard' | 'hops' | 'potato',
      scheme: (body.scheme ?? 'eu_organic') as CopperCertificationScheme,
      priorSixYearsAppliedKgCuHa: Number(body.priorSixYearsAppliedKgCuHa ?? 18.0),
      currentYearAppliedKgCuHa: Number(body.currentYearAppliedKgCuHa ?? 2.1),
      plannedNextPassKgCuHa: Number(body.plannedNextPassKgCuHa ?? 0.5),
      topsoilCopperMgPerKg: Number(body.topsoilCopperMgPerKg ?? 28),
    })
    return Response.json({ ok: true, data })
  },
})

export const SiloCo2AerationAction = new Action({
  name: 'SiloCo2AerationAction',
  description: 'Detect grain bin spoilage via headspace CO2 and gate cooling aeration fans by ambient dew point',
  method: 'POST',

  async handle(request: RequestInstance) {
    await rateLimit('agronomy-silo-co2', 60).per('minute')
    const body = getBody(request)
    const data = evaluateSiloCo2Aeration({
      siloId: String(body.siloId ?? 'SILO-WHEAT-02'),
      headspaceCo2Ppm: Number(body.headspaceCo2Ppm ?? 480),
      grainTempC: Number(body.grainTempC ?? 18.0),
      grainMoisturePct: Number(body.grainMoisturePct ?? 14.0),
      ambientTempC: Number(body.ambientTempC ?? 11.0),
      ambientRelativeHumidityPct: Number(body.ambientRelativeHumidityPct ?? 62),
    })
    return Response.json({ ok: true, data })
  },
})

export const SprayerWashpadAction = new Action({
  name: 'SprayerWashpadAction',
  description: 'Size Phytobac/biobed substrate and verify German WHG zero-discharge sprayer wash-pad compliance',
  method: 'POST',

  async handle(request: RequestInstance) {
    await rateLimit('agronomy-washpad', 60).per('minute')
    const body = getBody(request)
    const data = evaluateSprayerWashpadPhytobac({
      facilityName: String(body.facilityName ?? 'Hof-Washpad-1'),
      annualRinsateLiters: Number(body.annualRinsateLiters ?? 4500),
      substrateVolumeM3: Number(body.substrateVolumeM3 ?? 5.5),
      substrateMoisturePct: Number(body.substrateMoisturePct ?? 30),
      hasRainRoofCover: body.hasRainRoofCover !== undefined ? Boolean(body.hasRainRoofCover) : true,
      stormDrainIsolated: body.stormDrainIsolated !== undefined ? Boolean(body.stormDrainIsolated) : true,
      inFieldTripleRinsePerformed: body.inFieldTripleRinsePerformed !== undefined ? Boolean(body.inFieldTripleRinsePerformed) : true,
    })
    return Response.json({ ok: true, data })
  },
})

export default CopperFungicideCapAction
