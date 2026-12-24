import type { LonLat } from '../geospatial/primitives'
import { AssessmentRefusal } from '../assessment-refusal'
import { pointInRing, segmentsCross, segmentsOf } from '../geospatial/primitives'
import { parseStrictFiniteNumber } from '../validation-guards'

/**
 * EUROCAE ED-269 European U-Space UAS Geographical Zone Parser & Verifier.
 *
 * Evaluates holding parcels or flight coordinates against ED-269 airspace
 * GeoJSON zones (`PROHIBITED`, `REQ_AUTHORISATION`, `CONDITIONAL`) covering
 * airports, Naturschutzgebiete, hospitals, and temporary NOTAM restrictions.
 */

export interface Ed269ZoneApplicability {
  permanent: boolean
  startDateTime: string | null
  endDateTime: string | null
}

export interface Ed269ZoneFeature {
  identifier: string
  name: string
  restriction: 'PROHIBITED' | 'REQ_AUTHORISATION' | 'CONDITIONAL' | 'NO_RESTRICTION'
  /**
   * Heights above ground, in metres. The lower one is 0 when it is given above
   * sea level: without the terrain nobody can say how much room is under it.
   */
  lowerLimitM: number
  /** Null when the zone gives none, or gives it above sea level. */
  upperLimitM: number | null
  reason?: string
  zoneAuthority?: string | null
  applicability?: Ed269ZoneApplicability
  polygon: LonLat[]
}

export interface UspaceAirspaceVerdict {
  flightPermittedWithoutExtraClearance: boolean
  status: 'CLEAR' | 'REQ_AUTHORISATION' | 'PROHIBITED'
  /**
   * How high the flight may go without anybody's clearance: under the open
   * category's 120 m, and under the lowest restricted zone it touches. 0 when
   * such a zone starts at the ground.
   */
  maxAglMeters: number
  evaluatedAtIso?: string
  intersectingZones: Array<{
    identifier: string
    name: string
    restriction: Ed269ZoneFeature['restriction']
    reason: string
    zoneAuthority?: string | null
  }>
}

const RESTRICTIONS = ['PROHIBITED', 'REQ_AUTHORISATION', 'CONDITIONAL', 'NO_RESTRICTION'] as const
export const MAX_ED269_ZONES = 200
const MAX_ZONE_POINTS = 500

function readablePoint(point: unknown): LonLat | null {
  if (!Array.isArray(point) || point.length < 2)
    return null
  const lon = parseStrictFiniteNumber(point[0], { min: -180, max: 180 })
  const lat = parseStrictFiniteNumber(point[1], { min: -90, max: 90 })
  return lon === null || lat === null ? null : [lon, lat]
}

const FEET = 0.3048

/** A zone's height in metres, or null when it gives none. An unknown unit is refused: feet read as metres are wrong threefold. */
function heightM(raw: unknown, unit: unknown, identifier: string): number | null {
  if (raw === undefined || raw === null || raw === '')
    return null
  const value = parseStrictFiniteNumber(raw)
  const uom = String(unit ?? 'M').trim().toUpperCase()
  if (value === null || !['M', 'MTR', 'FT'].includes(uom))
    throw new AssessmentRefusal(`Zone ${identifier} gives a height that cannot be read. Heights are numbers in M or FT.`)
  return uom === 'FT' ? value * FEET : value
}

/** A circle as 72 corners just outside it, so nothing inside the circle is outside the ring. */
function circleRing(center: unknown, radius: unknown): LonLat[] | null {
  const middle = readablePoint(center)
  const metres = parseStrictFiniteNumber(radius, { min: 0.1, max: 200_000 })
  if (!middle || metres === null || Math.abs(middle[1]) > 85)
    return null
  const reach = metres / Math.cos(Math.PI / 72)
  return Array.from({ length: 72 }, (_, i): LonLat => {
    const angle = i * Math.PI / 36
    const north = reach * Math.cos(angle) / 110_500
    return [middle[0] + reach * Math.sin(angle) / (111_000 * Math.cos((Math.abs(middle[1]) + Math.abs(north)) * Math.PI / 180)), middle[1] + north]
  })
}

function parseApplicability(raw: unknown, identifier: string): Ed269ZoneApplicability | undefined {
  if (raw === undefined || raw === null)
    return undefined
  const entry = Array.isArray(raw) ? raw[0] : raw
  if (!entry || typeof entry !== 'object')
    throw new AssessmentRefusal(`Zone ${identifier} has an unreadable applicability block.`)
  const rec = entry as Record<string, unknown>
  const permanent = rec.permanent === true || String(rec.permanent ?? '').toUpperCase() === 'YES'
  const startRaw = rec.startDateTime ?? rec.startDate
  const endRaw = rec.endDateTime ?? rec.endDate
  const parseIso = (v: unknown, label: string): string | null => {
    if (v === undefined || v === null || v === '')
      return null
    const text = String(v).trim()
    const ms = Date.parse(text)
    if (!Number.isFinite(ms))
      throw new AssessmentRefusal(`Zone ${identifier} has an unreadable applicability ${label} timestamp.`)
    return new Date(ms).toISOString()
  }
  const startDateTime = parseIso(startRaw, 'startDateTime')
  const endDateTime = parseIso(endRaw, 'endDateTime')
  if (startDateTime && endDateTime && Date.parse(endDateTime) < Date.parse(startDateTime))
    throw new AssessmentRefusal(`Zone ${identifier} applicability endDateTime precedes startDateTime.`)
  return { permanent, startDateTime, endDateTime }
}

function zoneActiveAt(zone: Ed269ZoneFeature, atMs: number): boolean {
  const app = zone.applicability
  if (!app || app.permanent)
    return true
  if (app.startDateTime && atMs < Date.parse(app.startDateTime))
    return false
  if (app.endDateTime && atMs > Date.parse(app.endDateTime))
    return false
  return true
}

/**
 * The zones of an ED-269 document. A zone that cannot be read is refused and
 * not skipped: the flight could be inside it and would be told it is clear.
 */
export function parseEd269Zones(rawJson: unknown): Ed269ZoneFeature[] {
  let obj: any = rawJson
  try {
    if (typeof rawJson === 'string')
      obj = JSON.parse(rawJson)
  }
  catch {
    throw new AssessmentRefusal('The airspace zones are not readable JSON.')
  }
  const list: any[] | null = Array.isArray(obj?.features) ? obj.features : Array.isArray(obj) ? obj : null
  if (!list || list.length === 0 || list.length > MAX_ED269_ZONES)
    throw new AssessmentRefusal(`Give 1 to ${MAX_ED269_ZONES} airspace zones to check against. Without one nothing can be called clear.`)

  return list.flatMap((item, index): Ed269ZoneFeature[] => {
    const identifier = String(item?.identifier ?? item?.properties?.identifier ?? `ZONE-${index + 1}`)
    const restriction = String(item?.restriction ?? item?.properties?.restriction ?? 'CONDITIONAL').toUpperCase() as Ed269ZoneFeature['restriction']
    const applicability = parseApplicability(item?.applicability ?? item?.properties?.applicability, identifier)
    const rawAuthority = item?.zoneAuthority ?? item?.properties?.zoneAuthority
    const zoneAuthority = Array.isArray(rawAuthority)
      ? String(rawAuthority[0]?.name ?? '').trim() || null
      : typeof rawAuthority === 'object' && rawAuthority !== null
        ? String(rawAuthority.name ?? '').trim() || null
        : typeof rawAuthority === 'string' && rawAuthority.trim() ? rawAuthority.trim() : null
    // ED-269 gives a zone a list of volumes; GeoJSON gives it one geometry.
    const volumes: any[] = Array.isArray(item?.geometry) ? item.geometry : [item?.geometry]
    if (volumes.length === 0)
      throw new AssessmentRefusal(`Zone ${identifier} has no outline, so the flight cannot be checked against it.`)
    return volumes.map((volume) => {
      const shape = volume?.horizontalProjection
      const ring = (shape?.type === 'Circle' ? circleRing(shape.center, shape.radius) : null) ?? shape?.coordinates?.[0] ?? volume?.coordinates?.[0] ?? item?.polygon
      const polygon = Array.isArray(ring) && ring.length >= 3 && ring.length <= MAX_ZONE_POINTS ? ring.map(readablePoint) : []
      if (polygon.length === 0 || polygon.includes(null))
        throw new AssessmentRefusal(`Zone ${identifier} has no readable polygon of 3 to ${MAX_ZONE_POINTS} points, so the flight cannot be checked against it.`)
      const given = (key: string) => volume?.[key] ?? item?.[key] ?? item?.properties?.[key]
      const unit = given('uomDimensions')
      const aboveGround = (reference: unknown) => ['', 'AGL', 'SFC'].includes(String(reference ?? '').trim().toUpperCase())
      const lower = heightM(given('lowerLimit'), unit, identifier)
      const upper = heightM(given('upperLimit'), unit, identifier) ?? heightM(item?.upperLimitM ?? item?.properties?.upperLimitM, 'M', identifier)
      return {
        identifier,
        name: String(item?.name ?? item?.properties?.name ?? 'Unnamed U-Space Zone'),
        restriction: RESTRICTIONS.includes(restriction) ? restriction : 'CONDITIONAL',
        lowerLimitM: aboveGround(given('lowerVerticalReference')) ? Math.max(0, lower ?? 0) : 0,
        upperLimitM: aboveGround(given('upperVerticalReference')) ? upper : null,
        reason: String(item?.reason ?? item?.properties?.reason ?? 'Airspace restriction'),
        ...(zoneAuthority ? { zoneAuthority } : {}),
        ...(applicability ? { applicability } : {}),
        polygon: polygon as LonLat[],
      }
    })
  })
}

/** Whether the flight touches a zone: a leg crossing its edge, a point inside it, or the whole zone inside the flown area. */
function touches(flight: readonly LonLat[], zone: readonly LonLat[]): boolean {
  if (flight.some(point => pointInRing(point, zone)))
    return true
  // Three points or more also stand for the parcel they enclose, so a zone in the middle of it counts.
  const legs = segmentsOf(flight, true)
  const edges = segmentsOf(zone, true)
  return legs.some(([a, b]) => edges.some(([c, d]) => segmentsCross(a, b, c, d)))
    || (flight.length >= 3 && pointInRing(zone[0]!, flight))
}

/**
 * Check a flight, given as the points it visits or the corners of the parcel
 * it covers, against airspace zones. Heights are not matched against the
 * flight's own: a zone it touches is reported whatever its limits, and
 * `maxAglMeters` says how much room is left under it.
 */
export function evaluateUspaceZones(
  flightPoints: readonly LonLat[],
  zones: readonly Ed269ZoneFeature[],
  atIso?: string,
): UspaceAirspaceVerdict {
  if (flightPoints.length === 0 || flightPoints.some(point => readablePoint(point) === null))
    throw new AssessmentRefusal('Every flight point needs a longitude and a latitude, in that order.')
  if (zones.length === 0)
    throw new AssessmentRefusal('No airspace zones were given, so nothing can be called clear.')
  const atMs = atIso ? Date.parse(atIso) : Date.now()
  if (!Number.isFinite(atMs))
    throw new AssessmentRefusal('The airspace evaluation timestamp cannot be read.')
  const hits: UspaceAirspaceVerdict['intersectingZones'] = []
  let maxAglMeters = 120

  for (const zone of zones) {
    if (!zoneActiveAt(zone, atMs))
      continue
    if (!touches(flightPoints, zone.polygon))
      continue
    hits.push({
      identifier: zone.identifier,
      name: zone.name,
      restriction: zone.restriction,
      reason: zone.reason || 'ED-269 restriction',
      ...(zone.zoneAuthority ? { zoneAuthority: zone.zoneAuthority } : {}),
    })
    // A free zone allows flight up to its top; a restricted one only below its bottom.
    const free = zone.restriction === 'NO_RESTRICTION' ? zone.upperLimitM ?? 120 : zone.lowerLimitM
    maxAglMeters = Math.min(maxAglMeters, Math.max(0, Math.floor(free)))
  }

  const hasProhibited = hits.some(h => h.restriction === 'PROHIBITED')
  const hasAuthReq = hits.some(h => h.restriction === 'REQ_AUTHORISATION' || h.restriction === 'CONDITIONAL')

  return {
    flightPermittedWithoutExtraClearance: !hasProhibited && !hasAuthReq,
    status: hasProhibited ? 'PROHIBITED' : hasAuthReq ? 'REQ_AUTHORISATION' : 'CLEAR',
    maxAglMeters,
    ...(atIso ? { evaluatedAtIso: new Date(atMs).toISOString() } : {}),
    intersectingZones: hits,
  }
}
