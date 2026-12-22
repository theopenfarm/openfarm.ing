import { statfsSync, statSync } from 'node:fs'

/** Room for one more copy of the database, one unpacked to check it, and the database's own growth. */
const COPIES = 3
const SPARE_BYTES = 512 * 1024 * 1024

export interface BackupSpace {
  enough: boolean
  freeBytes: number
  neededBytes: number
  message: string
}

const sizeOf = (path: string) => statSync(path, { throwIfNoEntry: false })?.size ?? 0
const megabytes = (bytes: number) => `${Math.round(bytes / 1_048_576)} MB`

/**
 * Whether the disk has room for the next backup of `databasePath`. The live
 * database shares that disk: a copy that fills it stops every write.
 */
export function backupSpace(databasePath: string, freeBytes?: number): BackupSpace {
  const disk = freeBytes === undefined ? statfsSync(databasePath) : null
  const free = freeBytes ?? disk!.bavail * disk!.bsize
  const needed = (sizeOf(databasePath) + sizeOf(`${databasePath}-wal`)) * COPIES + SPARE_BYTES
  const enough = free >= needed
  return {
    enough,
    freeBytes: free,
    neededBytes: needed,
    message: `${megabytes(free)} free on the database's disk, ${megabytes(needed)} needed for the next backup.`,
  }
}
