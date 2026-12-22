import { test } from 'bun:test'
import { runPrivateDatabaseFixture } from '../support/private-database'

test('spray lockouts and vet treatments are entered and corrected from the website, and a grant keeps to its ticked fields', async () => {
  await runPrivateDatabaseFixture('Waiting period forms', 'tests/fixtures/waiting-period-forms.ts', 'waiting-period-forms')
}, 150_000)
