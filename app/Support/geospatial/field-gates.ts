/**
 * The gates between a holding's fields, as places on the ground.
 *
 * A gate is stored on one of the two fields it joins, as a point on that
 * field's own map. Herd drives are only planned through recorded gates, and
 * use one in either direction, so it is listed under both fields here.
 */

import type { LonLat } from './parcel-import'
import { fromFieldSpace, toFieldSpace } from './parcel-import'
import { parseGates } from '../herding/moves/inputs'

/** A gate further than this from either outline joins something else. */
export const GATE_REACH_M = 50

export const MAX_GATES = 32

interface FieldRow { id?: unknown, name?: unknown, gates?: unknown, world_geometry?: unknown }

export interface FieldGate {
  /** The field the gate is stored on, and which of its gates it is. */
  fieldId: number
  key: string
  otherFieldName: string
  label: string
  widthM: number | null
  /** `52.60050, 10.00200`, the form maps copy a place in. */
  position: string
}

interface Survey { ring: LonLat[], bbox: [number, number, number, number] }

/** The surveyed outline of a field, or null when it was never imported. */
export function surveyOf(field: FieldRow): Survey | null {
  try {
    const world = typeof field.world_geometry === 'string' ? JSON.parse(field.world_geometry) : field.world_geometry
    const usable = Array.isArray(world?.ring) && world.ring.length >= 3 && Array.isArray(world.bbox) && world.bbox.length === 4 && world.bbox.every(Number.isFinite)
    return usable ? { ring: world.ring, bbox: world.bbox } : null
  }
  catch {
    return null
  }
}

/** Names one gate of a field, for removing it. */
export function gateKey(gate: { toFieldId: number, x: number, y: number }): string {
  return `${gate.toFieldId}:${gate.x}:${gate.y}`
}

/** A place written as `latitude, longitude`; null when it cannot be read as one. */
export function readPosition(raw: unknown): LonLat | null {
  const match = /^\s*(-?\d{1,2}(?:\.\d+)?)\s*[,;\s]\s*(-?\d{1,3}(?:\.\d+)?)\s*$/.exec(String(raw ?? ''))
  if (!match)
    return null
  const [latitude, longitude] = [Number(match[1]), Number(match[2])]
  return Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180 ? [longitude, latitude] : null
}

/** How far a place is from the nearest point of an outline, in metres. */
export function metresToOutline([lon, lat]: LonLat, ring: readonly LonLat[]): number {
  const east = 111_320 * Math.cos(lat * Math.PI / 180)
  const north = 110_574
  const points = ring.map(([x, y]) => [(x - lon) * east, (y - lat) * north] as const)
  return Math.min(...points.map(([ax, ay], i) => {
    const [bx, by] = points[(i + 1) % points.length]!
    const span = (bx - ax) ** 2 + (by - ay) ** 2
    const along = span === 0 ? 0 : Math.max(0, Math.min(1, -(ax * (bx - ax) + ay * (by - ay)) / span))
    return Math.hypot(ax + along * (bx - ax), ay + along * (by - ay))
  }))
}

/** Where a gate lies on a field's own map. */
export function gateOnField(place: LonLat, survey: Survey): { x: number, y: number } {
  const [x, y] = toFieldSpace(place, survey.bbox)
  return { x, y }
}

/** Every field's gates, by field id. A gate on a field never surveyed has no position on the ground and is left out. */
export function gatesByField(fields: readonly FieldRow[]): Map<number, FieldGate[]> {
  const names = new Map(fields.map(field => [Number(field.id), String(field.name ?? '')]))
  const found = new Map<number, FieldGate[]>()
  const list = (fieldId: number, gate: FieldGate) => found.set(fieldId, [...found.get(fieldId) ?? [], gate])
  for (const field of fields) {
    const survey = surveyOf(field)
    const fieldId = Number(field.id)
    for (const gate of survey ? parseGates(field.gates) : []) {
      if (!names.has(gate.toFieldId))
        continue
      const [lon, lat] = fromFieldSpace([gate.x, gate.y], survey!.bbox)
      const shared = { fieldId, key: gateKey(gate), label: gate.label ?? '', widthM: gate.widthM ?? null, position: `${lat.toFixed(5)}, ${lon.toFixed(5)}` }
      list(fieldId, { ...shared, otherFieldName: names.get(gate.toFieldId)! })
      list(gate.toFieldId, { ...shared, otherFieldName: names.get(fieldId)! })
    }
  }
  return found
}
