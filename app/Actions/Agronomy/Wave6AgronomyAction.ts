import { Action } from '@stacksjs/actions'
import { rateLimit } from '@stacksjs/router'
import type { BbchCrop } from '../../Support/agronomy/bbch-gdd'
import { forecastBbchStage } from '../../Support/agronomy/bbch-gdd'
import { computeNutrientBalance } from '../../Support/agronomy/nutrient-balance'
import { evaluateHerbicideResistanceRisk } from '../../Support/agronomy/resistance-guard'
import { evaluateDriftBufferZones } from '../../Support/geospatial/buffer-zones'

export const ResistanceCheckAction = new Action({
  name: 'ResistanceCheckAction',
  description: 'Evaluate HRAC herbicide Mode-of-Action resistance rotation risk for a parcel',
  method: 'POST',

  async handle(request: RequestInstance) {
    await rateLimit('agronomy-resistance', 60).per('minute')
    const body = (request as unknown as { jsonBody?: Record<string, any> }).jsonBody ?? {}
    const proposedHracGroup = String(body.proposedHracGroup ?? request.get('proposed_hrac_group') ?? '').trim()
    if (!proposedHracGroup)
      return Response.json({ ok: false, message: 'Provide proposedHracGroup (e.g. "1", "2", "15").' }, { status: 422 })

    const seasonYear = Number(body.seasonYear ?? request.get('season_year'))
    const targetWeed = String(body.targetWeed ?? request.get('target_weed') ?? '').trim()
    if (!Number.isInteger(seasonYear) || !targetWeed)
      return Response.json({ ok: false, message: 'Provide the seasonYear the pass is for and the targetWeed.' }, { status: 422 })

    const verdict = evaluateHerbicideResistanceRisk({
      parcelName: String(body.parcelName ?? request.get('parcel_name') ?? 'Field Parcel'),
      proposedHracGroup,
      targetWeed,
      seasonYear,
      history: Array.isArray(body.history) ? body.history : [],
    })
    return Response.json({ ok: true, data: verdict })
  },
})

export const NutrientBalanceAction = new Action({
  name: 'NutrientBalanceAction',
  description: 'Compute farm-gate Stoffstrombilanz (N and P2O5) compliance ledger',
  method: 'POST',

  async handle(request: RequestInstance) {
    await rateLimit('agronomy-nutrient', 60).per('minute')
    const body = (request as unknown as { jsonBody?: Record<string, any> }).jsonBody ?? {}
    const arableHectares = Number(body.arableHectares ?? request.get('arable_hectares') ?? 0)
    if (!Number.isFinite(arableHectares) || arableHectares <= 0)
      return Response.json({ ok: false, message: 'Provide positive arableHectares.' }, { status: 422 })

    const nutrientFields = [
      Number(body.mineralNitrogenKg ?? 0),
      Number(body.organicManureNitrogenKg ?? 0),
      Number(body.legumeFixationNitrogenKg ?? 0),
      Number(body.harvestNitrogenOfftakeKg ?? 0),
      Number(body.mineralP2o5Kg ?? 0),
      Number(body.organicP2o5Kg ?? 0),
      Number(body.harvestP2o5OfftakeKg ?? 0),
    ]
    if (nutrientFields.some(v => !Number.isFinite(v) || v < 0)) {
      return Response.json({ ok: false, message: 'Nutrient balance inputs must be finite non-negative numbers.' }, { status: 422 })
    }
    const ledger = computeNutrientBalance({
      farmName: String(body.farmName ?? 'Open Farming Holding'),
      seasonYear: Number(body.seasonYear ?? new Date().getUTCFullYear()),
      arableHectares,
      mineralNitrogenKg: nutrientFields[0]!,
      organicManureNitrogenKg: nutrientFields[1]!,
      legumeFixationNitrogenKg: nutrientFields[2]!,
      harvestNitrogenOfftakeKg: nutrientFields[3]!,
      mineralP2o5Kg: nutrientFields[4]!,
      organicP2o5Kg: nutrientFields[5]!,
      harvestP2o5OfftakeKg: nutrientFields[6]!,
      priorTwoYearsNitrogenBalanceKgHa: Array.isArray(body.priorTwoYearsNitrogenBalanceKgHa)
        ? body.priorTwoYearsNitrogenBalanceKgHa.slice(0, 10).map(Number).filter(Number.isFinite)
        : [],
    })
    return Response.json({ ok: true, data: ledger })
  },
})

export const BbchForecastAction = new Action({
  name: 'BbchForecastAction',
  description: 'Forecast BBCH 00-99 crop growth stage and BienSchV flowering bee lock from GDD',
  method: 'POST',

  async handle(request: RequestInstance) {
    await rateLimit('agronomy-bbch', 60).per('minute')
    const body = (request as unknown as { jsonBody?: Record<string, any> }).jsonBody ?? {}
    const crop = body.crop ?? request.get('crop')
    const gdd = body.accumulatedGdd ?? request.get('accumulated_gdd')
    if (crop === undefined || crop === null || crop === '' || gdd === undefined || gdd === null || String(gdd).trim() === '')
      return Response.json({ ok: false, message: 'Provide the crop and its accumulatedGdd.' }, { status: 422 })
    try {
      const verdict = forecastBbchStage({ crop: crop as BbchCrop, accumulatedGdd: Number(gdd) })
      return Response.json({ ok: true, data: verdict })
    }
    catch (error) {
      if (error instanceof RangeError)
        return Response.json({ ok: false, message: error.message }, { status: 422 })
      throw error
    }
  },
})

export const BufferCheckAction = new Action({
  name: 'BufferCheckAction',
  description: 'Verify Haversine waterway, organic neighbor, and residential spray drift buffers',
  method: 'POST',

  async handle(request: RequestInstance) {
    await rateLimit('agronomy-buffer', 60).per('minute')
    const body = (request as unknown as { jsonBody?: Record<string, any> }).jsonBody ?? {}
    const rawVertices = Array.isArray(body.parcelVertices) ? body.parcelVertices : []
    const rawFeatures = Array.isArray(body.sensitiveFeatures) ? body.sensitiveFeatures : []
    if (rawVertices.length === 0)
      return Response.json({ ok: false, message: 'Provide parcelVertices [[lon, lat], ...].' }, { status: 422 })
    if (rawVertices.length > 500 || rawFeatures.length > 100)
      return Response.json({ ok: false, message: 'Limits exceeded: max 500 parcelVertices and 100 sensitiveFeatures.' }, { status: 422 })

    const verdict = evaluateDriftBufferZones(rawVertices, rawFeatures)
    return Response.json({ ok: true, data: verdict })
  },
})

export default ResistanceCheckAction
