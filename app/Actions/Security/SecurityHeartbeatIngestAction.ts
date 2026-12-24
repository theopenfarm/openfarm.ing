import { Action } from '@stacksjs/actions'
import { rateLimit } from '@stacksjs/router'
import { holdingId } from '../../Support/farmer-ownership'
import { answerEdge, authenticateEdgeRequest } from '../../Support/security/edge-auth'
import { recordSensorHeartbeats } from '../../Support/security/incidents'

const PRIVATE_JSON = { 'Cache-Control': 'private, no-store', 'Vary': 'Authorization, Cookie' }
const MAX_SENSORS = 200

/**
 * Heartbeats from a holding's edge dock: one entry per perimeter sensor it
 * heard from. A sensor that reports is marked seen, and one the watchdog had
 * flagged offline comes back online. Only an edge dock may post here, with an
 * `edge:ingest` API key or a body signed with the holding's key.
 */
export default new Action({
  name: 'SecurityHeartbeatIngestAction',
  description: 'Record perimeter sensor heartbeats from a holding\'s edge dock',
  method: 'POST',

  async handle(request: RequestInstance) {
    await rateLimit('security-heartbeat-ingest', 120).per('minute')

    const edge = await authenticateEdgeRequest(request)
    if (edge.kind === 'refused')
      return edge.response
    if (edge.kind === 'none')
      return Response.json({ ok: false, message: 'Edge dock credentials required.' }, { status: 401, headers: PRIVATE_JSON })

    const raw = edge.payload !== null ? edge.payload.sensors : request.get('sensors')
    if (!Array.isArray(raw) || raw.length === 0 || raw.length > MAX_SENSORS)
      return Response.json({ ok: false, message: `Send between 1 and ${MAX_SENSORS} sensor heartbeats.` }, { status: 422, headers: { ...PRIVATE_JSON, ...edge.headers } })

    const beats: Array<{ sensorId: number, reading?: string, batteryPercent?: number, upsOnBattery?: boolean }> = []
    for (const item of raw) {
      const rec = item && typeof item === 'object' ? item as Record<string, unknown> : null
      const sensorId = holdingId(rec?.sensor_id ?? rec?.sensorId)
      if (!rec || sensorId === null)
        return Response.json({ ok: false, message: 'Every heartbeat needs a valid sensor_id.' }, { status: 422, headers: { ...PRIVATE_JSON, ...edge.headers } })
      const reading = rec.reading ?? rec.last_reading
      const battery = rec.battery_percent ?? rec.batteryPercent
      const batteryPercent = battery === undefined || battery === null ? undefined : Number(battery)
      if (batteryPercent !== undefined && !(Number.isFinite(batteryPercent) && batteryPercent >= 0 && batteryPercent <= 100))
        return Response.json({ ok: false, message: 'battery_percent must be between 0 and 100.' }, { status: 422, headers: { ...PRIVATE_JSON, ...edge.headers } })
      const ups = rec.ups_on_battery ?? rec.upsOnBattery
      beats.push({
        sensorId,
        reading: reading === undefined || reading === null ? undefined : String(reading).trim().slice(0, 160),
        batteryPercent,
        upsOnBattery: ups === undefined || ups === null ? undefined : ups === true || ups === 1 || ups === '1' || ups === 'true',
      })
    }

    return await answerEdge(edge, async () => Response.json({ ok: true, ...await recordSensorHeartbeats(edge.farmId, beats) }, { status: 200, headers: { ...PRIVATE_JSON, ...edge.headers } }))
  },
})
