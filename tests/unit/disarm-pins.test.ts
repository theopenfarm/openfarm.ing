import { test } from 'bun:test'
import { runPrivateDatabaseFixture } from '../support/private-database'

test('disarm and duress PINs: who may set them, and what a duress disarm leaves on site', async () => {
  await runPrivateDatabaseFixture('Disarm PINs', 'tests/fixtures/disarm-pins.ts', 'disarm-pins')
}, 240_000)
