/**
 * A link that opens walking directions to a `[longitude, latitude]` position
 * in the phone's map app, or an empty string when there is no position to walk
 * to. 0, 0 is what a missing position was stored as, not a field.
 */
export function walkingDirectionsUrl(position: readonly [number, number] | null | undefined): string {
  if (!position)
    return ''
  const [longitude, latitude] = position
  if (!Number.isFinite(longitude) || !Number.isFinite(latitude) || (longitude === 0 && latitude === 0))
    return ''
  return `https://www.google.com/maps/dir/?api=1&destination=${latitude},${longitude}&travelmode=walking`
}
