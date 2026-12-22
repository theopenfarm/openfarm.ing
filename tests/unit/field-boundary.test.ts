import { test } from 'bun:test'
import { runPrivateDatabaseFixture } from '../support/private-database'

test('a field takes a new boundary with its gates kept in place, and a herd a new head count', async () => {
  await runPrivateDatabaseFixture('Field boundary', 'tests/fixtures/field-boundary.ts', 'field-boundary')
}, 150_000)
