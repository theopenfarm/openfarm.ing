/**
 * Distance over the earth's surface between two points given in degrees.
 *
 * The haversine on a sphere of the IUGG mean radius: within half a per cent of
 * the ellipsoid everywhere, which is well inside what a buffer zone, a drone
 * route or an impossible-travel check needs. Four modules had their own copy,
 * two of them on a 6371 km radius and two on this one.
 */

/** IUGG mean earth radius, metres. */
export const EARTH_MEAN_RADIUS_M = 6_371_008.8

/** Metres in one degree of latitude on that sphere, rounded. */
export const METRES_PER_DEGREE = 111_195

export function greatCircleMeters(latA: number, lonA: number, latB: number, lonB: number): number {
  const rad = Math.PI / 180
  const dLat = (latB - latA) * rad
  const dLon = (lonB - lonA) * rad
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(latA * rad) * Math.cos(latB * rad) * Math.sin(dLon / 2) ** 2
  return 2 * EARTH_MEAN_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)))
}

export function greatCircleKm(latA: number, lonA: number, latB: number, lonB: number): number {
  return greatCircleMeters(latA, lonA, latB, lonB) / 1000
}
