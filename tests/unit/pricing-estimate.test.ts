import { test } from 'bun:test'
import { runPrivateDatabaseFixture } from '../support/private-database'

test('the pricing estimate lists what it assumes, counts running costs and says when nothing pays', async () => {
  await runPrivateDatabaseFixture('Pricing estimate', 'tests/fixtures/pricing-estimate.ts', 'pricing-estimate')
}, 280_000)
