import { test } from 'bun:test'
import { runPrivateDatabaseFixture } from '../support/private-database'

test('only holdings granting emergency:halt can be halted, and a requested holding narrows the halt', async () => {
  await runPrivateDatabaseFixture('Emergency halt access', 'tests/fixtures/emergency-halt-access.ts', 'emergency-halt-access')
}, 240_000)
