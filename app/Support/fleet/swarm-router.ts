/**
 * Multi-Field Drone Fleet Route & Crosswind Track Optimizer.
 *
 * Sequences field visits from a home dock using nearest-neighbor + 2-opt TSP
 * refinement to cut ferry distance, estimates battery swap stops, and aligns
 * flight track heading perpendicular to prevailing wind to reduce drift.
 */

import { AssessmentRefusal } from '../assessment-refusal'
import { greatCircleKm } from '../geospatial/great-circle'

/** The route search compares every pair of fields, so one plan covers at most this many. */
export const MAX_ROUTE_FIELDS = 40

export interface FieldWaypoint {
  fieldId: number
  fieldName: string
  lat: number
  lon: number
  hectares: number
}

export interface SwarmRoutePlan {
  orderedFields: Array<{
    order: number
    fieldId: number
    fieldName: string
    legDistanceKm: number
    hectares: number
  }>
  totalFerryDistanceKm: number
  naiveDistanceKm: number
  distanceSavedKm: number
  recommendedTrackHeadingDeg: number
  estimatedBatterySwaps: number
  advisory: string
}

function tourDistanceKm(dockLat: number, dockLon: number, seq: FieldWaypoint[]): number {
  if (seq.length === 0)
    return 0
  let total = 0
  let curLat = dockLat
  let curLon = dockLon
  for (const wp of seq) {
    total += greatCircleKm(curLat, curLon, wp.lat, wp.lon)
    curLat = wp.lat
    curLon = wp.lon
  }
  total += greatCircleKm(curLat, curLon, dockLat, dockLon)
  return total
}

export function planSwarmFieldRoute(input: {
  dockLat: number
  dockLon: number
  windFromDeg: number
  hectaresPerBattery: number
  fields: FieldWaypoint[]
}): SwarmRoutePlan {
  if (!(Number.isFinite(input.dockLat) && input.dockLat >= -90 && input.dockLat <= 90 && Number.isFinite(input.dockLon) && input.dockLon >= -180 && input.dockLon <= 180))
    throw new AssessmentRefusal('Give the dock\'s latitude and longitude.')
  if (!Number.isFinite(input.windFromDeg))
    throw new AssessmentRefusal('Give the direction the wind comes from, in degrees.')
  if (!(Number.isFinite(input.hectaresPerBattery) && input.hectaresPerBattery > 0))
    throw new AssessmentRefusal('Give the hectares one battery covers.')
  const dockLat = input.dockLat
  const dockLon = input.dockLon
  // A plan that quietly left a field out would look complete, so a field it cannot place refuses the plan.
  const fields = input.fields
  if (fields.length > MAX_ROUTE_FIELDS)
    throw new AssessmentRefusal(`One route covers at most ${MAX_ROUTE_FIELDS} fields and ${fields.length} were given. Split them into several routes.`)
  const unusable = fields.findIndex(f => !(
    Number.isFinite(f?.lat) && f.lat >= -90 && f.lat <= 90
    && Number.isFinite(f.lon) && f.lon >= -180 && f.lon <= 180
    && Number.isFinite(f.hectares) && f.hectares >= 0
  ))
  if (unusable !== -1)
    throw new AssessmentRefusal(`Field ${unusable + 1} (${fields[unusable]?.fieldName || 'unnamed'}) needs a latitude, a longitude and its hectares.`)
  const naiveDistanceKm = Number(tourDistanceKm(dockLat, dockLon, fields).toFixed(2))

  // Nearest-neighbor construction
  const remaining = [...fields]
  const ordered: FieldWaypoint[] = []
  let curLat = dockLat
  let curLon = dockLon
  while (remaining.length > 0) {
    let bestIdx = 0
    let bestDist = Infinity
    for (let i = 0; i < remaining.length; i++) {
      const candidate = remaining[i]
      if (!candidate)
        continue
      const d = greatCircleKm(curLat, curLon, candidate.lat, candidate.lon)
      if (d < bestDist) {
        bestDist = d
        bestIdx = i
      }
    }
    const [picked] = remaining.splice(bestIdx, 1)
    if (picked) {
      ordered.push(picked)
      curLat = picked.lat
      curLon = picked.lon
    }
  }

  // 2-opt local refinement
  let improved = true
  let guard = 0
  while (improved && guard < 30 && ordered.length >= 4) {
    improved = false
    guard += 1
    const baseDist = tourDistanceKm(dockLat, dockLon, ordered)
    for (let i = 0; i < ordered.length - 1; i++) {
      for (let j = i + 1; j < ordered.length; j++) {
        const candidate = [
          ...ordered.slice(0, i),
          ...ordered.slice(i, j + 1).reverse(),
          ...ordered.slice(j + 1),
        ]
        if (tourDistanceKm(dockLat, dockLon, candidate) + 0.001 < baseDist) {
          ordered.splice(0, ordered.length, ...candidate)
          improved = true
          break
        }
      }
      if (improved)
        break
    }
  }

  const totalFerryDistanceKm = Number(tourDistanceKm(dockLat, dockLon, ordered).toFixed(2))
  const distanceSavedKm = Number(Math.max(0, naiveDistanceKm - totalFerryDistanceKm).toFixed(2))

  // Align track perpendicular to wind direction (0..179 deg) to minimize cross-swath drift.
  const windDeg = ((input.windFromDeg % 360) + 360) % 360
  const recommendedTrackHeadingDeg = (windDeg + 90) % 180

  const totalHa = ordered.reduce((s, f) => s + f.hectares, 0)
  // The first battery is already in the drone. Floating point noise does not ask for one more.
  const batteries = Math.ceil(Number((totalHa / input.hectaresPerBattery).toFixed(9)))
  const estimatedBatterySwaps = Math.max(0, batteries - 1)

  let pLat = dockLat
  let pLon = dockLon
  const orderedFields = ordered.map((f, idx) => {
    const legDistanceKm = Number(greatCircleKm(pLat, pLon, f.lat, f.lon).toFixed(2))
    pLat = f.lat
    pLon = f.lon
    return {
      order: idx + 1,
      fieldId: f.fieldId,
      fieldName: f.fieldName,
      legDistanceKm,
      hectares: f.hectares,
    }
  })

  return {
    orderedFields,
    totalFerryDistanceKm,
    naiveDistanceKm,
    distanceSavedKm,
    recommendedTrackHeadingDeg,
    estimatedBatterySwaps,
    advisory: `Optimized ${ordered.length}-field loop (${totalFerryDistanceKm} km, saved ${distanceSavedKm} km vs. input order). Fly ${recommendedTrackHeadingDeg} deg crosswind tracks.`,
  }
}
