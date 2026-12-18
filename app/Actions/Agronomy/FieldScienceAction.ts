import { Action } from '@stacksjs/actions'
import { rateLimit } from '@stacksjs/router'
import {
  analyzeRecurringHotspots,
  assessFrostInversionRisk,
  assessSoilTrafficability,
  computeCarbonMrvSummary,
  computeCropWaterStress,
} from '../../Support/agronomy/field-science'
import { evaluateWeatherWindow } from '../../Support/agronomy/sustainability'

/**
 * `POST /api/agronomy/assess`
 *
 * Deterministic agronomy assessment endpoint covering orchard radiation-frost
 * inversion mixing, CWSI deficit irrigation, soil compaction trafficability,
 * EU CRCF carbon MRV, recurring hotspot clustering, and spray/flight windows.
 */
export default new Action({
  name: 'FieldScienceAction',
  description: 'Evaluate frost inversion, CWSI irrigation, soil compaction, carbon MRV, and weather windows',
  method: 'POST',

  async handle(request: RequestInstance) {
    await rateLimit('agronomy-assess', 60).per('minute')
    const body = (request as unknown as { jsonBody?: Record<string, any> }).jsonBody ?? {}

    const result: Record<string, unknown> = {}
    if (body.frost)
      result.frost = assessFrostInversionRisk(body.frost)
    if (body.irrigation)
      result.irrigation = computeCropWaterStress(body.irrigation)
    if (body.compaction)
      result.compaction = assessSoilTrafficability(body.compaction)
    if (body.carbon)
      result.carbon = computeCarbonMrvSummary(body.carbon)
    if (body.weather)
      result.weather = evaluateWeatherWindow(body.weather)
    if (Array.isArray(body.hotspots)) {
      const rawCell = body.cellSize !== undefined ? Number(body.cellSize) : 0.15
      const cellSize = Number.isFinite(rawCell) && rawCell >= 0.01 && rawCell <= 1.0 ? rawCell : 0.15
      result.hotspots = analyzeRecurringHotspots(body.hotspots.slice(0, 1000), cellSize)
    }

    if (Object.keys(result).length === 0)
      return Response.json({ ok: false, message: 'Provide at least one assessment block: frost, irrigation, compaction, carbon, weather, or hotspots.' }, { status: 422 })

    return Response.json({ ok: true, data: result })
  },
})
