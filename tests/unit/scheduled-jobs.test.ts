import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'bun:test'
import { runPrivateDatabaseFixture } from '../support/private-database'

test('scheduled jobs survive a crash and a clock change, report a silent drive, and retry a refused digest', async () => {
  const locks = mkdtempSync(join(tmpdir(), 'scheduler-locks-'))
  try {
    await runPrivateDatabaseFixture('Scheduled jobs', 'tests/fixtures/scheduled-jobs.ts', 'scheduled-jobs', { MAIL_MAILER: 'capture', QUEUE_DRIVER: 'database', SCHEDULE_LOCKS: locks })
  }
  finally {
    rmSync(locks, { recursive: true, force: true })
  }
}, 240_000)
