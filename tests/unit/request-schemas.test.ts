import { expect, test } from 'bun:test'
import { runPrivateDatabaseFixture } from '../support/private-database'

test('the API document asks for exactly the fields the server refuses to do without', async () => {
  const oracle = JSON.parse(await runPrivateDatabaseFixture('Request schemas', 'tests/fixtures/request-schemas.ts', 'request-schemas', { STACKS_RATE_LIMIT_SCALE: '100' }))
  expect(oracle.refusals).toBeGreaterThan(100)
}, 240_000)
