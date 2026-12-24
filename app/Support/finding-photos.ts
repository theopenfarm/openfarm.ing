import { Buffer } from 'node:buffer'
import { createHash } from 'node:crypto'
import { db, sqliteWriteOptions } from '@stacksjs/database'
import { detectEvidenceMagic, MAX_EVIDENCE_BYTES, stripJpegExif } from './security/evidence-sanitizer'
import { storedFile } from './stored-files'

/**
 * A finding a person adds by hand, and the photo that shows it.
 *
 * The browser scales the photo down and sends it as JPEG in the form
 * (`mountPhotoPickers`), so a phone picture of several megabytes arrives as a
 * few hundred kilobytes. The camera's own notes, the place among them, are
 * taken out again here, whatever the browser did.
 */

/** What a person can see on a walk. Intruders and the perimeter belong to the security console. */
export const HAND_FINDING_KINDS = ['weed', 'disease', 'pest', 'nutrient', 'moisture', 'compaction', 'gap', 'wildlife', 'livestock', 'fence'] as const
export const FINDING_SEVERITIES = ['low', 'medium', 'high'] as const

/** Room for a few hundred photos per holding: they are in the database and so in every backup of it. */
const MAX_PHOTO_BYTES_PER_HOLDING = 100 * 1024 * 1024

export interface HandFinding {
  fieldId: number
  kind: typeof HAND_FINDING_KINDS[number]
  label: string
  severity: typeof FINDING_SEVERITIES[number]
  position: { latitude: number, longitude: number } | null
}

export type AddedFinding = { ok: true, id: number } | { ok: false, reason: 'field' | 'photo_full' }

/** The JPEG in a form value, cleaned, or null when it is none or too large. */
export function readPhoto(value: unknown): Uint8Array | null {
  if (typeof value !== 'string' || !/^[\w-]+$/.test(value) || value.length > Math.ceil(MAX_EVIDENCE_BYTES * 4 / 3))
    return null
  const bytes = new Uint8Array(Buffer.from(value, 'base64url'))
  if (detectEvidenceMagic(bytes) !== 'jpeg')
    return null
  return stripJpegExif(bytes).bytes
}

/** Store the finding, and its photo with it or neither. */
export async function addHandFinding(farmId: number, finding: HandFinding, photo: Uint8Array | null, now = new Date()): Promise<AddedFinding> {
  return db.transaction(async (): Promise<AddedFinding> => {
    const field = await db.selectFrom('fields').select(['id'])
      .where('id', '=', finding.fieldId).where('farm_id', '=', farmId).where('status', '=', 'active').executeTakeFirst()
    if (!field)
      return { ok: false, reason: 'field' }
    if (photo) {
      const [used] = await db.unsafe<{ total: unknown }>('SELECT COALESCE(SUM(byte_length), 0) AS total FROM detection_photos WHERE farm_id = ?', [farmId])
      if (Number(used?.total ?? 0) + photo.length > MAX_PHOTO_BYTES_PER_HOLDING)
        return { ok: false, reason: 'photo_full' }
    }
    const at = now.toISOString()
    const row = await db.insertInto('detections').values({
      uuid: crypto.randomUUID(),
      farm_id: farmId,
      mission_id: null,
      field_id: finding.fieldId,
      kind: finding.kind,
      label: finding.label,
      severity: finding.severity,
      latitude: finding.position?.latitude ?? null,
      longitude: finding.position?.longitude ?? null,
      status: 'open',
      created_at: at,
      updated_at: at,
    }).returning('id').executeTakeFirstOrThrow()
    const id = Number(row.id)
    if (photo) {
      await db.insertInto('detection_photos').values({
        farm_id: farmId,
        detection_id: id,
        sha256: createHash('sha256').update(photo).digest('hex'),
        byte_length: photo.length,
        ...storedFile(photo),
        created_at: at,
        updated_at: at,
      }).execute()
    }
    return { ok: true, id }
  }, sqliteWriteOptions())
}

/** Which of these findings have a photo. */
export async function findingsWithPhoto(farmId: number, detectionIds: readonly number[]): Promise<Set<number>> {
  const found = new Set<number>()
  for (let i = 0; i < detectionIds.length; i += 400) {
    const rows = await db.selectFrom('detection_photos').select(['detection_id'])
      .where('farm_id', '=', farmId).where('detection_id', 'in', detectionIds.slice(i, i + 400)).execute()
    for (const row of rows)
      found.add(Number(row.detection_id))
  }
  return found
}
