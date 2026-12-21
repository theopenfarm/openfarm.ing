import { test } from 'bun:test'
import { runPrivateDatabaseFixture } from '../support/private-database'

test('a detached holding loses each record the day its legal period ends, and goes with its last', async () => {
  await runPrivateDatabaseFixture('Detached holdings', 'tests/fixtures/detached-holdings.ts', 'detached-holdings')
}, 240_000)
