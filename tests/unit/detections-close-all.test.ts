import { test } from 'bun:test'
import { runPrivateDatabaseFixture } from '../support/private-database'

test('"all open" closes every open detection on the named holding, and none found since', async () => {
  await runPrivateDatabaseFixture('Close all detections', 'tests/fixtures/detections-close-all.ts', 'detections-close-all')
}, 280_000)
