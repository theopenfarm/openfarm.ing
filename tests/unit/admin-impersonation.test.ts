import { test } from 'bun:test'
import { runPrivateDatabaseFixture } from '../support/private-database'

test('audited admin support view enforces platform super-admin RBAC, step-up, read-only guard, banner rendering, and hash-chained audits', async () => {
  await runPrivateDatabaseFixture('Admin audited impersonation', 'tests/fixtures/admin-impersonation.ts', 'admin-impersonation')
}, 120_000)
