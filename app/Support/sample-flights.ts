import type { FlightTrackInput, MobPoint, TrackPoint } from './flight-recordings'
import type { SurveySpec } from './drone/survey-route'
import type { LonLat } from './geospatial/parcel-import'
import { planSurveyRoute } from './drone/survey-route'
import { METRES_PER_DEGREE } from './geospatial/great-circle'
import { fromFieldSpace } from './geospatial/parcel-import'

/**
 * Made-up recordings for the demonstration holdings, so a replay can be seen
 * before a drone has ever sent one. The same input always gives the same
 * flight. They are stored with `source` sample and labelled as such wherever
 * they are played; nothing here is ever used for a holding somebody runs.
 */

const RAD = Math.PI / 180
/** About as many points as one every three seconds on a half-hour flight. */
const SAMPLE_POINTS = 480
const CLIMB_SECONDS = 25

interface Ground { ring: LonLat[], bbox: [number, number, number, number] }

/** Lay a field that only has a drawing over the ground around its position, at its real size. */
export function sampleGround(field: { latitude?: unknown, longitude?: unknown, hectares?: unknown, boundary?: unknown }): Ground | null {
  const [lat, lon, hectares] = [Number(field.latitude), Number(field.longitude), Number(field.hectares)]
  let drawn: unknown
  try {
    drawn = typeof field.boundary === 'string' ? JSON.parse(field.boundary) : field.boundary
  }
  catch {
    return null
  }
  if (field.latitude == null || field.longitude == null || ![lat, lon, hectares].every(Number.isFinite) || hectares <= 0 || !Array.isArray(drawn) || drawn.length < 3)
    return null
  const points = drawn.map((point): LonLat => [Number(point?.[0]), Number(point?.[1])])
  const area = Math.abs(points.reduce((sum, [x, y], i) => {
    const [nextX, nextY] = points[(i + 1) % points.length]!
    return sum + x * nextY - nextX * y
  }, 0) / 2)
  if (!(area > 0.01))
    return null
  // The drawing's own square, in degrees, sized so that its outline encloses the field's hectares.
  const half = Math.sqrt(hectares * 10_000 / area) * 0.92 / 2 / METRES_PER_DEGREE
  const across = half / Math.cos(lat * RAD)
  const bbox: Ground['bbox'] = [lon - across, lat - half, lon + across, lat + half]
  return { ring: points.map(point => fromFieldSpace(point, bbox)), bbox }
}

function metres(from: LonLat, to: LonLat): { distance: number, heading: number } {
  const east = (to[0] - from[0]) * Math.cos((from[1] + to[1]) / 2 * RAD) * METRES_PER_DEGREE
  const north = (to[1] - from[1]) * METRES_PER_DEGREE
  return { distance: Math.hypot(east, north), heading: (Math.atan2(east, north) / RAD + 360) % 360 }
}

/** Walk along places at a steady pace, and say where one is after each equal share of the way. */
function alongWay(places: readonly LonLat[], samples: number): Array<{ at: LonLat, heading: number }> {
  const legs = places.slice(1).map((place, i) => ({ from: places[i]!, to: place, ...metres(places[i]!, place) })).filter(leg => leg.distance > 0)
  const total = legs.reduce((sum, leg) => sum + leg.distance, 0)
  const found: Array<{ at: LonLat, heading: number }> = []
  let leg = 0
  let before = 0
  for (let i = 0; i < samples && legs.length > 0; i++) {
    const target = total * i / (samples - 1)
    while (leg < legs.length - 1 && before + legs[leg]!.distance < target)
      before += legs[leg++]!.distance
    const { from, to, distance, heading } = legs[leg]!
    const share = Math.min(1, (target - before) / distance)
    found.push({ at: [from[0] + (to[0] - from[0]) * share, from[1] + (to[1] - from[1]) * share], heading })
  }
  return found
}

const place = (value: number) => Number(value.toFixed(7))
const one = (value: number) => Number(value.toFixed(1))

/** Up, along, and down again over the length of the flight. */
function flightPoints(way: ReturnType<typeof alongWay>, seconds: number, altitudeM: number): TrackPoint[] {
  const climb = Math.min(CLIMB_SECONDS, seconds / 5)
  return way.map(({ at, heading }, i) => {
    const t = seconds * i / (way.length - 1)
    const height = altitudeM * Math.min(1, t / climb, (seconds - t) / climb)
    return [one(t), place(at[1]), place(at[0]), one(Math.max(0, height)), Math.round(heading), Math.round(97 - 62 * t / Math.max(seconds, 1_800))]
  })
}

/** A survey over a field in the time the flight took, with as many lines as fit into it. */
export function sampleSurvey(ground: Ground, spec: SurveySpec, minutes: number, startedAt: string): FlightTrackInput | null {
  const seconds = Math.round(minutes * 60)
  if (seconds < 60)
    return null
  const reach = seconds * spec.speedMs
  let lineSpacingM = spec.lineSpacingM
  let route = planSurveyRoute({ ring: ground.ring, holes: [] }, ground.ring[0]!, { ...spec, lineSpacingM })
  // A large field in a short flight: fly every so many lines rather than faster than a drone can.
  for (let i = 0; route && route.distanceM > reach && i < 12; i++) {
    lineSpacingM *= Math.max(1.1, Math.min(4, route.distanceM / reach))
    route = planSurveyRoute({ ring: ground.ring, holes: [] }, ground.ring[0]!, { ...spec, lineSpacingM }) ?? route
  }
  if (!route)
    return null
  const start = ground.ring[0]!
  const way = alongWay([start, ...route.lines.flat(), start], SAMPLE_POINTS)
  return way.length > 1 ? { startedAt, points: flightPoints(way, seconds, spec.altitudeM), mobPoints: null } : null
}

/** A herd drive: the mob walks the corridor and the drone sweeps from side to side behind it. */
export function sampleDrive(corridor: readonly LonLat[], minutes: number, standoffM: number, altitudeM: number, startedAt: string): FlightTrackInput | null {
  const seconds = Math.round(minutes * 60)
  const way = seconds >= 60 && corridor.length > 1 ? alongWay(corridor, SAMPLE_POINTS) : []
  if (way.length < 2)
    return null
  const drone = way.map(({ at }, i) => {
    // The bearing over a stretch rather than one leg, so the drone rounds a gate instead of jumping across it.
    const ahead = way[Math.min(way.length - 1, i + 14)]!.at
    const behind = way[Math.max(0, i - 14)]!.at
    const { heading } = metres(behind, ahead)
    const sweep = Math.sin(i / 11) * standoffM * 0.7
    const back = Math.sqrt(Math.max(1, (standoffM * 1.15) ** 2 - sweep ** 2))
    const east = -Math.sin(heading * RAD) * back + Math.cos(heading * RAD) * sweep
    const north = -Math.cos(heading * RAD) * back - Math.sin(heading * RAD) * sweep
    return { at: [at[0] + east / METRES_PER_DEGREE / Math.cos(at[1] * RAD), at[1] + north / METRES_PER_DEGREE] as LonLat, heading }
  })
  return {
    startedAt,
    points: flightPoints(drone, seconds, altitudeM),
    mobPoints: way.filter((_, i) => i % 4 === 0 || i === way.length - 1).map(({ at }, i, all): MobPoint => [one(seconds * (i === all.length - 1 ? 1 : i * 4 / (way.length - 1))), place(at[1]), place(at[0])]),
  }
}
