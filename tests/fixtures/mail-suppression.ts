import assert from 'node:assert/strict'
import { database } from '@stacksjs/config'
import { db } from '@stacksjs/database'
import { getSuppressions, isSuppressed, mail, suppress } from '@stacksjs/email'
import { log } from '@stacksjs/logging'

const privateDatabase = process.env.DB_DATABASE_PATH
assert(privateDatabase, 'Private database path is required')
assert.equal(database.connections?.sqlite.database, privateDatabase, 'Private database admission')
mail.fake()

const leaver = 'Unsubscribed.Farmer@Example.test'
const stayer = 'still-subscribed@example.test'

// The migrations create the table the mailer checks before every send.
const table = await db.unsafe(`SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'email_suppressions'`).execute() as unknown[]
assert.equal(table.length, 1, 'email_suppressions exists after migrate')

// An unsubscribe is stored once, under the canonical address.
await suppress(leaver, 'unsubscribe', 'list unsubscribe link')
await suppress(leaver, 'unsubscribe', 'second click')
assert.equal((await getSuppressions(leaver)).length, 1, 'a repeated unsubscribe is stored once')
assert.equal(await isSuppressed(leaver.toLowerCase(), 'unsubscribe'), true, 'the address is matched regardless of case')
assert.equal(await isSuppressed(stayer), false)

// A broadcast to the address is refused; one to anyone else still goes out.
const refused = await mail.send({ tag: 'broadcast', to: leaver, subject: 'Field notes', text: 'Seasonal update' })
assert.equal(refused.success, false, 'mail to an unsubscribed address is not sent')
assert.equal(refused.provider, 'suppression', 'the suppression list refused it, not the transport')
assert.equal(refused.message, 'suppressed:unsubscribe')
const delivered = await mail.send({ tag: 'broadcast', to: stayer, subject: 'Field notes', text: 'Seasonal update' })
assert.equal(delivered.success, true, 'mail to other addresses still goes out')

console.log(JSON.stringify({ oracle: 'mail-suppression', tableExists: true, storedOnce: true, caseInsensitive: true, broadcastRefused: true, othersDelivered: true }))
await log.flush()
