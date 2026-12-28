import { test } from 'bun:test'
import { runPrivateDatabaseFixture } from '../support/private-database'

test('every farm page shows each visitor what is theirs, prints typed text as text, and says how a form went', async () => {
  await runPrivateDatabaseFixture('Farm pages render', 'tests/fixtures/farm-pages-render.ts', 'farm-pages-render', { MAIL_MAILER: 'capture' })
}, 280_000)
