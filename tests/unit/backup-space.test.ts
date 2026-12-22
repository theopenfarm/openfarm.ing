import { afterAll, expect, test } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { backupSpace } from '../../app/Support/backup-space'
import { runProjectProcess } from '../support/processes'

const dir = mkdtempSync(join(tmpdir(), 'openfarm-space-'))
const database = join(dir, 'app.sqlite')
writeFileSync(database, Buffer.alloc(1_000_000))
writeFileSync(`${database}-wal`, Buffer.alloc(500_000))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

test('a backup needs room for three copies of the database and its log, and half a gigabyte to spare', () => {
  const needed = 3 * 1_500_000 + 512 * 1024 * 1024
  expect(backupSpace(database, needed)).toMatchObject({ enough: true, neededBytes: needed })
  expect(backupSpace(database, needed - 1).enough).toBe(false)
})

test('the release step measures the disk the database is on', async () => {
  const result = await runProjectProcess('Backup space', ['cloud/check-backup-space.ts'], { env: { PATH: process.env.PATH, DB_DATABASE_PATH: database }, expectExit: null })
  expect(result.stdout + result.stderr).toMatch(/MB free on the database's disk/)
})
