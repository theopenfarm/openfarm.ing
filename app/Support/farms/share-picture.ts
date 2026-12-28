import type { FarmPhotoRef } from './profiles'
import { photoFile } from './photos'
import { publicFarmPage } from './profiles'

/**
 * The picture that goes with a link to a farm's page in a chat or on a social
 * network: its cover, or else the first photo of its gallery. JPEG, since not all of
 * them read WebP, and small, since some leave out a heavy one.
 */

const SHARE_WIDTH = 1200

const shownWith = (farm: { cover: FarmPhotoRef | null, gallery: readonly FarmPhotoRef[] }): FarmPhotoRef | undefined => farm.cover ?? farm.gallery[0]

/** Where that picture is, empty when the farm has none. A new cover gets a new address, since networks keep what they fetched. */
export function sharePictureUrl(farm: { slug: string, cover: FarmPhotoRef | null, gallery: readonly FarmPhotoRef[] }): string {
  const photo = shownWith(farm)
  return photo ? `https://openfarm.ing/api/farm-profiles/${farm.slug}/share.jpg?photo=${photo.id}` : ''
}

export async function sharePicture(slug: unknown): Promise<Uint8Array<ArrayBuffer> | null> {
  const farm = await publicFarmPage(slug)
  const shown = farm && shownWith(farm)
  const photo = shown ? await photoFile(farm.id, shown.id, null) : null
  if (!photo)
    return null
  try {
    const small = new Uint8Array(await new Bun.Image(photo.bytes, { maxPixels: 16_000_000 }).resize(SHARE_WIDTH, undefined, { withoutEnlargement: true }).jpeg({ quality: 80 }).bytes())
    return small.length < photo.bytes.length ? small : photo.bytes
  }
  catch {
    return photo.bytes
  }
}
