import { test } from 'bun:test'
import { runPrivateDatabaseFixture } from '../support/private-database'

test('every herding scenario opens with a mission form the browser lets through', async () => {
  await runPrivateDatabaseFixture('Playground fields', 'tests/fixtures/playground-fields.ts', 'playground-fields')
}, 280_000)
