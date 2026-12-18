/**
 * Multi-Field Drone Fleet Route & Crosswind Track Optimizer.
 *
 * Sequences field visits from a home dock using nearest-neighbor + 2-opt TSP
 * refinement to cut ferry distance, estimates battery swap stops, and aligns
 * flight track heading perpendicular to prevailing wind to reduce drift.
 */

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

function haversineKm(aLat: number, aLon: number, bLat: number, bLon: number): number {
  const R = 6371
  const toRad = (deg: number) => (deg * Math.PI) / 180
  const dLat = toRad(bLat - aLat)
  const dLon = toRad(bLon - aLon)
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(aLat)) * Math.cos(toRad(bLat)) * Math.sin(dLon / 2) ** 2
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)))
}

function tourDistanceKm(dockLat: number, dockLon: number, seq: FieldWaypoint[]): number {
  if (seq.length === 0)
    return 0
  let total = 0
  let curLat = dockLat
  let curLon = dockLon
  for (const wp of seq) {
    total += haversineKm(curLat, curLon, wp.lat, wp.lon)
    curLat = wp.lat
    curLon = wp.lon
  }
  total += haversineKm(curLat, curLon, dockLat, dockLon)
  return total
}

export function planSwarmFieldRoute(input: {
  dockLat: number
  dockLon: number
  windFromDeg?: number
  hectaresPerBattery?: number
  fields: FieldWaypoint[]
}): SwarmRoutePlan {
  const fields = input.fields.slice(0, 40)
  const naiveDistanceKm = Number(tourDistanceKm(input.dockLat, input.dockLon, fields).toFixed(2))

  // Nearest-neighbor construction
  const remaining = [...fields]
  const ordered: FieldWaypoint[] = []
  let curLat = input.dockLat
  let curLon = input.dockLon
  while (remaining.length > 0) {
    let bestIdx = 0
    let bestDist = Infinity
    for (let i = 0; i < remaining.length; i++) {
      const candidate = remaining[i]
      if (!candidate)
        continue
      const d = haversineKm(curLat, curLon, candidate.lat, candidate.lon)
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
    const baseDist = tourDistanceKm(input.dockLat, input.dockLon, ordered)
    for (let i = 0; i < ordered.length - 1; i++) {
      for (let j = i + 1; j < ordered.length; j++) {
        const candidate = [
          ...ordered.slice(0, i),
          ...ordered.slice(i, j + 1).reverse(),
          ...ordered.slice(j + 1),
        ]
        if (tourDistanceKm(input.dockLat, input.dockLon, candidate) + 0.001 < baseDist) {
          ordered.splice(0, ordered.length, ...candidate)
          improved = true
          break
        }
      }
      if (improved)
        break
    }
  }

  const totalFerryDistanceKm = Number(tourDistanceKm(input.dockLat, input.dockLon, ordered).toFixed(2))
  const distanceSavedKm = Number(Math.max(0, naiveDistanceKm - totalFerryDistanceKm).toFixed(2))

  // Align track perpendicular to wind direction (0..179 deg) to minimize cross-swath drift.
  const windDeg = ((Number(input.windFromDeg ?? 270) % 360) + 360) % 360
  const recommendedTrackHeadingDeg = (windDeg + 90) % 180

  const totalHa = ordered.reduce((s, f) => s + Math.max(0, f.hectares), 0)
  const haPerPack = Math.max(2, Number(input.hectaresPerBattery ?? 18))
  const estimatedBatterySwaps = Math.max(1, Math.ceil(totalHa / haPerPack))

  let pLat = input.dockLat
  let pLon = input.dockLon
  const orderedFields = ordered.map((f, idx) => {
    const legDistanceKm = Number(haversineKm(pLat, pLon, f.lat, f.lon).toFixed(2))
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
