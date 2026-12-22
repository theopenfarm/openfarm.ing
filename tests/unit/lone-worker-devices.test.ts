import { test } from 'bun:test'
import { runPrivateDatabaseFixture } from '../support/private-database'

test('a lone-worker shift is found and ended from another device', async () => {
  await runPrivateDatabaseFixture('Lone-worker devices', 'tests/fixtures/lone-worker-devices.ts', 'lone-worker-devices')
}, 240_000)
