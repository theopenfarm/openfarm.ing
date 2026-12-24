import type { MarkedPhoto, PropertyReach } from './property'
import { demonstrationHoldings } from '../demo-holdings'
import { describedPhotos, fieldPictures, propertyFromAbove } from './property'

/** What a console page shows of a holding's ground: the marked-up photos, and whether the farm is made up. */
export async function landFromAbove(farmId: number, reach: PropertyReach, describe: Parameters<typeof describedPhotos>[1] = {}) {
  const marked = await propertyFromAbove(farmId, reach)
  return {
    photos: describedPhotos(marked, describe),
    demonstration: marked.length > 0 && (await demonstrationHoldings()).includes(farmId),
  }
}

/** A small picture of each field, by field id, for lists of fields and flights. */
export async function picturesOfFields(farmId: number, fields: number[] | null): Promise<ReturnType<typeof fieldPictures>> {
  const marked: MarkedPhoto[] = await propertyFromAbove(farmId, { fields, detections: [], herds: false })
  return fieldPictures(marked)
}
