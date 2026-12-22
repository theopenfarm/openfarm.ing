import process from 'node:process'
import { backupSpace } from '../app/Support/backup-space'

/**
 * Run from preStart just before the pre-deploy snapshot. A snapshot that fills
 * the disk would stop the running site from writing, so the release is refused
 * instead, with the live database untouched.
 */
const databasePath = process.env.DB_DATABASE_PATH
if (!databasePath) {
  console.error('DB_DATABASE_PATH is not set.')
  process.exit(1)
}

const space = backupSpace(databasePath)
if (!space.enough) {
  console.error(`Not enough room for the pre-deploy snapshot: ${space.message} Remove old copies from the backups folder or enlarge the disk.`)
  process.exit(1)
}
console.log(space.message)
