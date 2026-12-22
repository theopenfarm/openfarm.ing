import { test } from 'bun:test'
import { runPrivateDatabaseFixture } from '../support/private-database'

test('a finding is added by hand with a photo only the right people see', async () => {
  await runPrivateDatabaseFixture('Hand-added findings', 'tests/fixtures/hand-findings.ts', 'hand-findings')
}, 280_000)
