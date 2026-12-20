import { test } from 'bun:test'
import { runPrivateDatabaseFixture } from '../support/private-database'

test('a refused waitlist signup is answered on the page it came from', async () => {
  await runPrivateDatabaseFixture('Subscribe return', 'tests/fixtures/subscribe-return.ts', 'subscribe-return')
}, 240_000)
