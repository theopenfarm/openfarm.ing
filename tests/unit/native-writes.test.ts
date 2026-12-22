import { test } from 'bun:test'
import { runPrivateDatabaseFixture } from '../support/private-database'

test('the native apps change the farmer\'s own findings, flights and capabilities, and never another holding\'s', async () => {
  await runPrivateDatabaseFixture('Native writes', 'tests/fixtures/native-writes.ts', 'native-writes')
}, 240_000)
