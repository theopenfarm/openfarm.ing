import { Buffer } from 'node:buffer'
import { db } from '@stacksjs/database'
import { log } from '@stacksjs/logging'

/**
 * Pictures and survey files live in the database, so a backup, a restore and
 * the deletion of a holding all include them. They are stored as bytes. Until
 * December 2026 they were base64 text, a third larger; `content_base64` stays
 * for those rows until `compactStoredFiles` has moved them.
 */
const TABLES = ['detection_photos', 'flight_frames', 'survey_evidence_files'] as const
const BATCH = 20

/** The columns that hold a file's bytes. */
export function storedFile(bytes: Uint8Array): { content: Uint8Array, content_base64: string } {
  return { content: new Uint8Array(bytes), content_base64: '' }
}

/** A stored file's bytes, whichever way the row holds them. Null when the text is not base64 as we wrote it. */
export function storedBytes(row: { content?: unknown, content_base64?: unknown }): Uint8Array<ArrayBuffer> | null {
  if (row.content instanceof Uint8Array)
    return new Uint8Array(row.content)
  const text = String(row.content_base64 ?? '')
  const bytes = Buffer.from(text, 'base64')
  return text && bytes.toString('base64') === text ? new Uint8Array(bytes) : null
}

/** Move the bytes of older rows out of their text, a few rows per statement so nobody waits. */
export async function compactStoredFiles(maxRows = 5_000): Promise<number> {
  let moved = 0
  for (const table of TABLES) {
    for (let after = 0; moved < maxRows;) {
      const rows = await db.selectFrom(table).select(['id', 'content_base64', 'byte_length'])
        .where('content', 'is', null).where('id', '>', after).orderBy('id', 'asc').limit(BATCH).execute() as { id: number, content_base64: string, byte_length: number }[]
      if (rows.length === 0)
        break
      for (const row of rows) {
        const bytes = storedBytes(row)
        // One that is damaged is left as it is, for whoever looks into it.
        if (!bytes || bytes.length !== Number(row.byte_length)) {
          log.warn(`[stored-files] ${table} ${row.id} does not hold what it says and was left alone`)
          continue
        }
        await db.updateTable(table).set(storedFile(bytes)).where('id', '=', row.id).where('content', 'is', null).execute()
        moved++
      }
      after = Number(rows.at(-1)!.id)
    }
  }
  return moved
}
