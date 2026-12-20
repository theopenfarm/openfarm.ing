import { test } from 'bun:test'
import { runPrivateDatabaseFixture } from '../support/private-database'

test('imagery:attach puts a stitched image on the newest completed flight and refuses bad input', async () => {
  await runPrivateDatabaseFixture('Imagery attach', 'tests/fixtures/imagery-attach.ts', 'imagery-attach')
}, 240_000)
