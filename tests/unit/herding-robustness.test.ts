import { test } from 'bun:test'
import { runPrivateDatabaseFixture } from '../support/private-database'

test('the robustness proof is read from the deploy, and never holds up other requests when it has to be simulated', async () => {
  await runPrivateDatabaseFixture('Herding robustness', 'tests/fixtures/herding-robustness.ts', 'herding-robustness')
}, 240_000)
