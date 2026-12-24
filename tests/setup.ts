/**
 * Test Setup
 *
 * Runs before every test file and initialises the test environment.
 */

import { applyRuntimeDirectoryEnv } from '@stacksjs/path'
import { bootTestEnvironment } from '@stacksjs/testing'
import { DIAGNOSTIC_MIGRATIONS, RECEIPT_MIGRATIONS } from './support/receipt-migrations'

// The suite does not go through the preloader, so point stx and ts-cloud at
// `storage/` here too. Without it a test that renders a template or touches a
// cloud helper would write to `.stx` / `.ts-cloud` in the project root.
applyRuntimeDirectoryEnv()

// Test env plus the server's auto-imports, so app code written without
// imports (`new Action(...)`, `route.get(...)`, `User.find(...)`) loads here
// exactly as it does in the running app.
await bootTestEnvironment()

// Run the same receipt, error and failed-job schema used by the app on the
// disposable test connection: every migration of each table, in order.
const { db } = await import('@stacksjs/database')
for (const migration of [...RECEIPT_MIGRATIONS, ...DIAGNOSTIC_MIGRATIONS]) {
  const sql = (await Bun.file(new URL(`../database/migrations/${migration}`, import.meta.url)).text()).replace(/--[^\n]*/g, '')
  for (const statement of sql.split(';').filter(sql => sql.trim()))
    // A temporary table cannot point at one outside the temporary schema.
    await db.unsafe(statement.replace('CREATE TABLE', 'CREATE TEMP TABLE').replaceAll(/ REFERENCES "\w+"\s*\("\w+"\)(?: ON (?:DELETE|UPDATE) (?:CASCADE|RESTRICT|SET NULL|NO ACTION))*/gi, '')).execute()
}
