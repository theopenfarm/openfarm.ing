import { Action } from '@stacksjs/actions'
import { rateLimit } from '@stacksjs/router'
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

    const verdict = evaluateHerbicideResistanceRisk({
      parcelName: String(body.parcelName ?? request.get('parcel_name') ?? 'Field Parcel'),
      proposedHracGroup,
      targetWeed: String(body.targetWeed ?? request.get('target_weed') ?? 'blackgrass'),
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

    const ledger = computeNutrientBalance({
      farmName: String(body.farmName ?? 'Open Farming Holding'),
      seasonYear: Number(body.seasonYear ?? new Date().getUTCFullYear()),
      arableHectares,
      mineralNitrogenKg: Number(body.mineralNitrogenKg ?? 0),
      organicManureNitrogenKg: Number(body.organicManureNitrogenKg ?? 0),
      legumeFixationNitrogenKg: Number(body.legumeFixationNitrogenKg ?? 0),
      harvestNitrogenOfftakeKg: Number(body.harvestNitrogenOfftakeKg ?? 0),
      mineralP2o5Kg: Number(body.mineralP2o5Kg ?? 0),
      organicP2o5Kg: Number(body.organicP2o5Kg ?? 0),
      harvestP2o5OfftakeKg: Number(body.harvestP2o5OfftakeKg ?? 0),
      priorTwoYearsNitrogenBalanceKgHa: Array.isArray(body.priorTwoYearsNitrogenBalanceKgHa) ? body.priorTwoYearsNitrogenBalanceKgHa : [],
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
    const verdict = forecastBbchStage({
      crop: (body.crop ?? request.get('crop') ?? 'winter_wheat') as any,
      accumulatedGdd: Number(body.accumulatedGdd ?? request.get('accumulated_gdd') ?? 450),
    })
    return Response.json({ ok: true, data: verdict })
  },
})

export const BufferCheckAction = new Action({
  name: 'BufferCheckAction',
  description: 'Verify Haversine waterway, organic neighbor, and residential spray drift buffers',
  method: 'POST',

  async handle(request: RequestInstance) {
    await rateLimit('agronomy-buffer', 60).per('minute')
    const body = (request as unknown as { jsonBody?: Record<string, any> }).jsonBody ?? {}
    const vertices = Array.isArray(body.parcelVertices) ? body.parcelVertices : []
    const features = Array.isArray(body.sensitiveFeatures) ? body.sensitiveFeatures : []
    if (vertices.length === 0)
      return Response.json({ ok: false, message: 'Provide parcelVertices [[lon, lat], ...].' }, { status: 422 })

    const verdict = evaluateDriftBufferZones(vertices, features)
    return Response.json({ ok: true, data: verdict })
  },
})

export default ResistanceCheckAction
