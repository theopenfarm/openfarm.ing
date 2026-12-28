/**
 * The pictures of a farm's page in the size they are shown at. People upload
 * them up to 1600 pixels wide, which is right for a look at the whole picture
 * and ten times too much for a card on a phone.
 *
 * The small ones are made when first asked for and kept in memory only, so a
 * picture that is deleted leaves no copy behind on the disk.
 */

/** The only widths there are, so nobody can have the server make others all day. */
export const PHOTO_WIDTHS = [320, 640, 960, 1280] as const
export type PhotoWidth = typeof PHOTO_WIDTHS[number]

const QUALITY = 76
/** Room for a phone's camera at full size. A small file that claims to be a huge picture is not opened. */
const MAX_PIXELS = 16_000_000
const MAX_KEPT_BYTES = 48 * 1024 * 1024
/** What an entry takes besides the picture, so that the empty ones are bounded too. */
const ENTRY_BYTES = 256
/** Kept in place of a small picture that would not be smaller, or cannot be made. */
const NOT_SMALLER = new Uint8Array(0)

/** Where a picture is, whole or in one of the widths. */
export function photoHref(slug: string, id: number, width?: PhotoWidth): string {
  return `/api/farm-profiles/${slug}/photos/${id}${width ? `?width=${width}` : ''}`
}

/** All widths of a picture for `srcset`, so the browser takes the one that fits. */
export function photoSrcset(slug: string, id: number): string {
  return PHOTO_WIDTHS.map(width => `${photoHref(slug, id, width)} ${width}w`).join(', ')
}

/** The width an address asks for, or null for the whole picture. */
export function photoWidth(value: unknown): PhotoWidth | null {
  return PHOTO_WIDTHS.find(width => String(width) === value) ?? null
}

const kept = new Map<string, Uint8Array<ArrayBuffer>>()
const underway = new Map<string, Promise<Uint8Array<ArrayBuffer> | null>>()
let keptBytes = 0

/** Keep it as the newest, and let go of the ones nobody asked for the longest. */
function keep(key: string, bytes: Uint8Array<ArrayBuffer>): void {
  const before = kept.get(key)
  if (before) {
    kept.delete(key)
    keptBytes -= before.length + ENTRY_BYTES
  }
  kept.set(key, bytes)
  keptBytes += bytes.length + ENTRY_BYTES
  for (const [oldest, old] of kept) {
    if (keptBytes <= MAX_KEPT_BYTES)
      break
    kept.delete(oldest)
    keptBytes -= old.length + ENTRY_BYTES
  }
}

async function shrink(photo: Uint8Array, width: PhotoWidth): Promise<Uint8Array<ArrayBuffer>> {
  try {
    const small = new Uint8Array(await new Bun.Image(photo, { maxPixels: MAX_PIXELS }).resize(width, undefined, { withoutEnlargement: true }).webp({ quality: QUALITY }).bytes())
    return small.length < photo.length ? small : NOT_SMALLER
  }
  catch {
    return NOT_SMALLER
  }
}

/**
 * A picture as WebP, no wider than asked for. Null when it cannot be made
 * smaller, and the whole picture is the one to send. `sha256` names what is in
 * it; `read` is only called when the small one is not at hand.
 */
export async function smallPhoto(sha256: string, width: PhotoWidth, read: () => Promise<Uint8Array | null>): Promise<Uint8Array<ArrayBuffer> | null> {
  const key = `${sha256}/${width}`
  const known = kept.get(key)
  if (known)
    keep(key, known)
  let work = known ? Promise.resolve(known) : underway.get(key)
  if (!work) {
    work = read().then(photo => photo ? shrink(photo, width) : null).then((small) => {
      if (small)
        keep(key, small)
      return small
    }).finally(() => underway.delete(key))
    underway.set(key, work)
  }
  const small = await work
  return small?.length ? small : null
}
