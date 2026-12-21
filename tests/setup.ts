/**
 * Test Setup
 *
 * Runs before every test file. Sets environment variables that must
 * be present before any @stacksjs/* packages are evaluated, then
 * initialises the test environment.
 */

// Env vars that config reads at module-evaluation time
if (!Bun.env.STRIPE_SECRET_KEY)
  Bun.env.STRIPE_SECRET_KEY = 'sk_test_fake_key_for_testing'

import { applyRuntimeDirectoryEnv } from '@stacksjs/path'
import { bootTestEnvironment } from '@stacksjs/testing'
import { RECEIPT_MIGRATIONS } from './support/receipt-migrations'

// The suite does not go through the preloader, so point stx and ts-cloud at
// `storage/` here too. Without it a test that renders a template or touches a
// cloud helper would write to `.stx` / `.ts-cloud` in the project root.
applyRuntimeDirectoryEnv()

// Test env plus the server's auto-imports, so app code written without
// imports (`new Action(...)`, `route.get(...)`, `User.find(...)`) loads here
// exactly as it does in the running app.
await bootTestEnvironment()

// Run the same receipt schema used by the app on the disposable test connection:
// every migration of the table, in order.
const { db } = await import('@stacksjs/database')
for (const migration of RECEIPT_MIGRATIONS) {
  const sql = (await Bun.file(new URL(`../database/migrations/${migration}`, import.meta.url)).text()).replace(/--[^\n]*/g, '')
  for (const statement of sql.split(';').filter(sql => sql.trim()))
    await db.unsafe(statement.replace('CREATE TABLE', 'CREATE TEMP TABLE')).execute()
}
