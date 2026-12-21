/**
 * QGroundControl `.plan` (MAVLink mission + geofence) and GPX 1.1 exporter
 * for deterministic Open Farming herding runs.
 *
 * Converts normalised 0..1 field coordinates into local WGS-84 tangent-plane
 * coordinates around a holding anchor (defaulting to a representative German
 * pasture origin when no holding GPS coordinate is supplied), embedding:
 *  - MAV_CMD_NAV_TAKEOFF (22)
 *  - MAV_CMD_DO_CHANGE_SPEED (178) capped to the welfare speed limit
 *  - Decimated MAV_CMD_NAV_WAYPOINT (16) track points at exact AGL altitude
 *  - MAV_CMD_NAV_RETURN_TO_LAUNCH (20)
 *  - GeoFence inclusion polygon (paddock boundary) & exclusion polygons (hazards)
 */

import type { Envelope } from './envelope'
import type { Ring } from './geometry'
import type { SimState, World } from './sim'
import { TICK_SECONDS } from './sim'

const MIN_SAFE_ALT_M = 15
const MAX_EASA_ALT_M = 120

function safeAltM(raw: number, maxAllowedM = MAX_EASA_ALT_M): number {
  const cap = Number.isFinite(maxAllowedM) ? Math.min(MAX_EASA_ALT_M, Math.max(MIN_SAFE_ALT_M, maxAllowedM)) : MAX_EASA_ALT_M
  if (!Number.isFinite(raw))
    return MIN_SAFE_ALT_M
  return Number(Math.max(MIN_SAFE_ALT_M, Math.min(cap, raw)).toFixed(1))
}

function safeOrigin(origin?: GeoOrigin): GeoOrigin {
  if (origin && Number.isFinite(origin.lat) && Number.isFinite(origin.lon)
    && Math.abs(origin.lat) <= 90 && Math.abs(origin.lon) <= 180) {
    return {
      lat: origin.lat,
      lon: origin.lon,
      elevationM: Number.isFinite(origin.elevationM) ? origin.elevationM : 12,
    }
  }
  return DEFAULT_DEMO_ORIGIN
}

export interface GeoOrigin {
  lat: number
  lon: number
  /** Ground elevation AMSL in metres. */
  elevationM?: number
}

/** Default representative North-German pasture anchor for demo/playground exports. */
export const DEFAULT_DEMO_ORIGIN: GeoOrigin = {
  lat: 53.1435,
  lon: 8.2146,
  elevationM: 12,
}

export function fieldToLatLon(
  x: number,
  y: number,
  metresPerUnit: number,
  origin: GeoOrigin = DEFAULT_DEMO_ORIGIN,
): [number, number] {
  const eastM = (x - 0.5) * metresPerUnit
  // Field y grows downward in SVG coordinates, so north is inverted.
  const northM = (0.5 - y) * metresPerUnit
  const dLat = northM / 111_320
  const cosLat = Math.max(0.1, Math.cos((origin.lat * Math.PI) / 180))
  const dLon = eastM / (111_320 * cosLat)
  return [
    Number((origin.lat + dLat).toFixed(6)),
    Number((origin.lon + dLon).toFixed(6)),
  ]
}

function ringToPolygon(ring: Ring, metresPerUnit: number, origin: GeoOrigin): [number, number][] {
  return ring.map(([x, y]) => fieldToLatLon(x, y, metresPerUnit, origin))
}

export interface QGroundControlPlan {
  fileType: 'Plan'
  groundStation: string
  version: 1
  geoFence: {
    circles: unknown[]
    polygons: { inclusion: boolean, polygon: [number, number][], version: 1 }[]
    version: 2
  }
  mission: {
    cruiseSpeed: number
    firmwareType: number
    globalPlanAltitudeMode: number
    hoverSpeed: number
    items: Record<string, unknown>[]
    plannedHomePosition: [number, number, number]
    vehicleType: number
    version: 2
  }
  rallyPoints: {
    points: unknown[]
    version: 2
  }
}

export function buildQGroundControlPlan(
  world: World,
  frames: SimState[],
  envelope: Envelope,
  origin: GeoOrigin = DEFAULT_DEMO_ORIGIN,
): QGroundControlPlan {
  const resolvedOrigin = safeOrigin(origin)
  const first = frames[0]
  const elev = resolvedOrigin.elevationM ?? 12
  const homePt = first
    ? fieldToLatLon(first.drone.x, first.drone.y, world.metresPerUnit, resolvedOrigin)
    : fieldToLatLon(0.5, 0.5, world.metresPerUnit, resolvedOrigin)

  const items: Record<string, unknown>[] = []
  let seq = 1

  // 1. Takeoff to initial safe AGL altitude
  const takeoffAlt = safeAltM(first?.altitudeM ?? envelope.minAltitudeM, envelope.maxAltitudeM)
  items.push({
    AMSLAltAboveTerrain: null,
    Altitude: takeoffAlt,
    AltitudeMode: 1,
    autoContinue: true,
    command: 22, // MAV_CMD_NAV_TAKEOFF
    doJumpId: seq,
    frame: 3, // MAV_FRAME_GLOBAL_RELATIVE_ALT
    params: [0, 0, 0, null, homePt[0], homePt[1], takeoffAlt],
    type: 'SimpleItem',
  })
  seq++

  // 2. Cap horizontal airspeed to welfare envelope limit
  items.push({
    autoContinue: true,
    command: 178, // MAV_CMD_DO_CHANGE_SPEED
    doJumpId: seq,
    frame: 2, // MAV_FRAME_MISSION
    params: [1, Number(envelope.maxRepositionSpeedMs.toFixed(2)), -1, 0, 0, 0, 0],
    type: 'SimpleItem',
  })
  seq++

  // 3. Decimated track waypoints preserving spatial/altitude changes (always including the final frame)
  const step = Math.max(1, Math.floor(frames.length / 24))
  const indices: number[] = []
  for (let i = 0; i < frames.length; i += step)
    indices.push(i)
  if (frames.length > 0 && indices[indices.length - 1] !== frames.length - 1)
    indices.push(frames.length - 1)

  for (const i of indices) {
    const f = frames[i]!
    const [lat, lon] = fieldToLatLon(f.drone.x, f.drone.y, world.metresPerUnit, resolvedOrigin)
    const alt = safeAltM(f.altitudeM, envelope.maxAltitudeM)
    items.push({
      AMSLAltAboveTerrain: null,
      Altitude: alt,
      AltitudeMode: 1,
      autoContinue: true,
      command: 16, // MAV_CMD_NAV_WAYPOINT
      doJumpId: seq,
      frame: 3,
      params: [0, 2, 0, null, lat, lon, alt],
      type: 'SimpleItem',
    })
    seq++
  }

  // 4. Return to launch at completion
  items.push({
    autoContinue: true,
    command: 20, // MAV_CMD_NAV_RETURN_TO_LAUNCH
    doJumpId: seq,
    frame: 2,
    params: [0, 0, 0, 0, 0, 0, 0],
    type: 'SimpleItem',
  })

  const polygons: { inclusion: boolean, polygon: [number, number][], version: 1 }[] = []
  if (world.extent.length >= 3) {
    polygons.push({
      inclusion: true,
      polygon: ringToPolygon(world.extent, world.metresPerUnit, origin),
      version: 1,
    })
  }
  for (const hazard of world.hazards) {
    if (hazard.ring.length >= 3) {
      polygons.push({
        inclusion: false,
        polygon: ringToPolygon(hazard.ring, world.metresPerUnit, origin),
        version: 1,
      })
    }
  }

  return {
    fileType: 'Plan',
    groundStation: 'OpenFarming Herding Controller',
    version: 1,
    geoFence: {
      circles: [],
      polygons,
      version: 2,
    },
    mission: {
      cruiseSpeed: Number(envelope.maxRepositionSpeedMs.toFixed(2)),
      firmwareType: 12, // PX4 Pro
      globalPlanAltitudeMode: 1,
      hoverSpeed: Number(Math.min(envelope.maxRepositionSpeedMs, 1.5).toFixed(2)),
      items,
      plannedHomePosition: [homePt[0], homePt[1], elev],
      vehicleType: 2, // MAV_TYPE_QUADROTOR
      version: 2,
    },
    rallyPoints: {
      points: [],
      version: 2,
    },
  }
}

function escXml(s: unknown): string {
  // eslint-disable-next-line no-control-regex
  return String(s ?? '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;')
}

export function buildGpxTrack(
  world: World & { tickSeconds?: number },
  frames: SimState[],
  origin: GeoOrigin = DEFAULT_DEMO_ORIGIN,
  startIso = '2026-06-01T06:00:00Z',
): string {
  const resolvedOrigin = safeOrigin(origin)
  const elev = resolvedOrigin.elevationM ?? 12
  const startMs = Date.parse(startIso) || Date.UTC(2026, 5, 1, 6, 0, 0)
  const tickSec = Number.isFinite(world.tickSeconds) && (world.tickSeconds ?? 0) > 0 ? world.tickSeconds! : TICK_SECONDS
  const pts = frames.map((f) => {
    const [lat, lon] = fieldToLatLon(f.drone.x, f.drone.y, world.metresPerUnit, resolvedOrigin)
    const timeIso = new Date(startMs + Math.round(f.tick * tickSec * 1000)).toISOString()
    const alt = safeAltM(f.altitudeM)
    return `      <trkpt lat="${lat}" lon="${lon}"><ele>${(elev + alt).toFixed(1)}</ele><time>${timeIso}</time></trkpt>`
  }).join('\n')

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<gpx version="1.1" creator="Open Farming Herding Controller" xmlns="http://www.topografix.com/GPX/1/1">',
    `  <metadata><name>${escXml(world.name)}</name><desc>${escXml(world.brief)}</desc></metadata>`,
    '  <trk>',
    `    <name>${escXml(world.slug)}</name>`,
    '    <trkseg>',
    pts,
    '    </trkseg>',
    '  </trk>',
    '</gpx>',
    '',
  ].join('\n')
}

export interface MoveExportInput {
  name: string
  description?: string
  /** The corridor on the ground, latitude then longitude, from the holding's survey. */
  corridor: [number, number][]
  /** No-fly rings on the ground, latitude then longitude. */
  exclusions?: [number, number][][]
  altitudeM: number
  maxSpeedMs: number
}

function requireCorridor(corridor: [number, number][]): [number, number][] {
  const valid = corridor.filter(([lat, lon]) => Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180)
  if (valid.length < 2 || valid.length !== corridor.length)
    throw new RangeError('A flight plan needs the corridor\'s surveyed positions.')
  return valid
}

/**
 * Build a QGroundControl `.plan` mission directly from a farm `HerdMove` corridor
 * and welfare envelope caps (for `GET /api/herding/{id}/audit?format=plan`).
 * The positions are the surveyed corridor's own; altitudes are relative to the
 * launch point, whose ground elevation is not known and is left at zero.
 */
export function buildMoveQgcPlan(input: MoveExportInput): QGroundControlPlan {
  const pts = requireCorridor(input.corridor)
  const alt = safeAltM(input.altitudeM)
  const maxSpeed = Number.isFinite(input.maxSpeedMs) ? Number(Math.max(0.5, Math.min(15, input.maxSpeedMs)).toFixed(2)) : 1.6
  const home = pts[0]!

  const items: Record<string, unknown>[] = [
    {
      AMSLAltAboveTerrain: null,
      Altitude: alt,
      AltitudeMode: 1,
      autoContinue: true,
      command: 22,
      doJumpId: 1,
      frame: 3,
      params: [0, 0, 0, null, home[0], home[1], alt],
      type: 'SimpleItem',
    },
    {
      autoContinue: true,
      command: 178,
      doJumpId: 2,
      frame: 2,
      params: [1, maxSpeed, -1, 0, 0, 0, 0],
      type: 'SimpleItem',
    },
  ]

  let seq = 3
  for (const [lat, lon] of pts) {
    items.push({
      AMSLAltAboveTerrain: null,
      Altitude: alt,
      AltitudeMode: 1,
      autoContinue: true,
      command: 16,
      doJumpId: seq++,
      frame: 3,
      params: [0, 2, 0, null, lat, lon, alt],
      type: 'SimpleItem',
    })
  }

  items.push({
    autoContinue: true,
    command: 20,
    doJumpId: seq,
    frame: 2,
    params: [0, 0, 0, 0, 0, 0, 0],
    type: 'SimpleItem',
  })

  const polygons = (input.exclusions ?? [])
    .filter(ring => ring.length >= 3)
    .map(ring => ({
      inclusion: false,
      polygon: ring.map(([lat, lon]) => [lat, lon] as [number, number]),
      version: 1 as const,
    }))

  return {
    fileType: 'Plan',
    groundStation: 'OpenFarming Herding Controller',
    version: 1,
    geoFence: { circles: [], polygons, version: 2 },
    mission: {
      cruiseSpeed: maxSpeed,
      firmwareType: 12,
      globalPlanAltitudeMode: 1,
      hoverSpeed: Number(Math.min(maxSpeed, 1.5).toFixed(2)),
      items,
      plannedHomePosition: [home[0], home[1], 0],
      vehicleType: 2,
      version: 2,
    },
    rallyPoints: { points: [], version: 2 },
  }
}

/**
 * Build a GPX 1.1 route from a farm `HerdMove` corridor (for
 * `GET /api/herding/{id}/audit?format=gpx`). It is the planned path, so its
 * points carry no times, and no elevation, which is not known.
 */
export function buildMoveGpxTrack(input: MoveExportInput): string {
  const pts = requireCorridor(input.corridor)
  const trkpts = pts.map(([lat, lon]) => `      <trkpt lat="${lat}" lon="${lon}"></trkpt>`).join('\n')

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<gpx version="1.1" creator="Open Farming Herding Controller" xmlns="http://www.topografix.com/GPX/1/1">',
    `  <metadata><name>${escXml(input.name)}</name>${input.description ? `<desc>${escXml(input.description)}</desc>` : ''}</metadata>`,
    '  <trk>',
    `    <name>${escXml(input.name)}</name>`,
    '    <trkseg>',
    trkpts,
    '    </trkseg>',
    '  </trk>',
    '</gpx>',
    '',
  ].join('\n')
}
