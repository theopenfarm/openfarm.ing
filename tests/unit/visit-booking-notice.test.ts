import { test } from 'bun:test'
import { runPrivateDatabaseFixture } from '../support/private-database'

test('a visit booking mails the team, reply-to the farmer', async () => {
  await runPrivateDatabaseFixture('Visit booking notice', 'tests/fixtures/visit-booking-notice.ts', 'visit-booking-notice')
}, 150_000)
