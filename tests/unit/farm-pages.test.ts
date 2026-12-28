import { test } from 'bun:test'
import { runPrivateDatabaseFixture } from '../support/private-database'

test('farms run their public page, people follow and review it, and a listed farm is claimed only with proof', async () => {
  await runPrivateDatabaseFixture('Farm pages', 'tests/fixtures/farm-pages.ts', 'farm-pages', { MAIL_MAILER: 'capture' })
}, 280_000)
