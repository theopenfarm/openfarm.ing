import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { database } from '@stacksjs/config'
import { db } from '@stacksjs/database'
import { log } from '@stacksjs/logging'
import { visitsFor } from '../../app/Support/account'

const privateDatabase = process.env.DB_DATABASE_PATH
assert(privateDatabase, 'Private database path is required')
assert.equal(database.connections?.sqlite.database, privateDatabase, 'Private database admission')

// A booking from before addresses were lowercased on the way in.
await db.insertInto('demo_requests').values({ name: 'Anna', email: '  Anna.Bauer@Example.DE ', farm_name: 'Hof Bauer', status: 'new' } as any).execute()
assert.deepEqual(await visitsFor('anna.bauer@example.de', { verified: true }), [], 'the legacy booking is invisible before the migration')

const migration = readFileSync('database/migrations/0000000187-normalise-demo-request-emails.sql', 'utf8')
await db.unsafe(migration).execute()
await db.unsafe(migration).execute()

const visits = await visitsFor('Anna.Bauer@example.de', { verified: true })
assert.equal(visits.length, 1, 'the booking shows on the account once normalised')
assert.equal(visits[0]!.farmName, 'Hof Bauer')
const stored = await db.selectFrom('demo_requests').select(['email']).execute()
assert.deepEqual(stored.map(row => row.email), ['anna.bauer@example.de'])

console.log(JSON.stringify({ oracle: 'demo-request-emails', normalised: true, idempotent: true }))
await log.flush()
