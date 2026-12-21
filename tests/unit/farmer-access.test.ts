import { test } from 'bun:test'
import { runPrivateDatabaseFixture } from '../support/private-database'

test('native cookie sessions confine farmer API reads to owned holdings', async () => {
  await runPrivateDatabaseFixture('Farmer access', 'tests/fixtures/farmer-access.ts', 'native-farmer-read-ownership')
}, 150_000)
