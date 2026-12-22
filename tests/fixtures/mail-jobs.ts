import assert from 'node:assert/strict'
import { Database } from 'bun:sqlite'
import { database, email } from '@stacksjs/config'
import { CaptureEmailDriver } from '@stacksjs/email'
import SendWeeklyHoldingDigest from '../../app/Jobs/SendWeeklyHoldingDigest'
import SendWelcomeEmail from '../../app/Jobs/SendWelcomeEmail'

const privateDatabase = process.env.DB_DATABASE_PATH
assert(privateDatabase, 'Private database path is required')
assert.equal(database.connections?.sqlite.database, privateDatabase, 'Private database admission')
assert.equal(email.default, 'capture', 'mail is captured, not sent')

async function run(job: { handle?: unknown }, payload?: unknown): Promise<any> {
  assert.equal(typeof job.handle, 'function')
  return (job.handle as (payload?: unknown) => Promise<unknown>).call(job, payload)
}

// 1. The welcome email has a body, goes to the normalised address, and greets by name.
await run(SendWelcomeEmail, { email: '  Ana@Farm.TEST ', name: ' Ana ' })
assert.equal(CaptureEmailDriver.count(), 1)
const welcome = CaptureEmailDriver.last()!
assert.equal(String(welcome.to), 'ana@farm.test')
assert.match(String(welcome.subject), /^Welcome to .+$/)
assert.match(String(welcome.html), /<html lang="en">/)
assert.match(String(welcome.html), /Hi Ana,/)
assert.match(String(welcome.html), /https?:\/\/[^"]+\/dashboard"/)
assert(String(welcome.text).includes('Your account is ready'), 'the plain-text part is rendered too')

// 2. An account made on a German page is welcomed in German, with German links; no name, no greeting by name.
await run(SendWelcomeEmail, { email: 'bea@farm.test', name: '', locale: 'de' })
assert.equal(CaptureEmailDriver.count(), 2)
const german = CaptureEmailDriver.last()!
assert.match(String(german.subject), /^Willkommen bei .+$/)
assert.match(String(german.html), /<html lang="de">/)
assert.match(String(german.html), /\/de\/dashboard"/)
assert(String(german.text).includes('Ihr Konto ist bereit'), 'the German text part is rendered too')
assert(!String(german.text).includes('Hallo ,'), 'an empty name is not greeted')

// No address, no email.
await run(SendWelcomeEmail, { email: '   ', name: 'Nobody' })
assert.equal(CaptureEmailDriver.count(), 2)
CaptureEmailDriver.clear()

/** Have the mail provider refuse every delivery while `work` runs. */
async function refusingDelivery<T>(work: () => Promise<T>): Promise<T> {
  const send = CaptureEmailDriver.prototype.send
  CaptureEmailDriver.prototype.send = async () => ({ success: false, message: 'Mailbox unavailable', provider: 'capture' })
  try {
    return await work()
  }
  finally {
    CaptureEmailDriver.prototype.send = send
  }
}

// A refused welcome fails the job, so the queue retries it.
await assert.rejects(refusingDelivery(() => run(SendWelcomeEmail, { email: 'ana@farm.test', name: 'Ana' })), 'a refused welcome email fails the job')

// 2. The weekly digest goes to each holding's owner once a week, skips
//    unowned farms, and retries a holding whose owner has no address.
const db = new Database(privateDatabase, { readwrite: true })
db.exec(`
  INSERT INTO users (id, name, email, password) VALUES (1, 'Bea', 'bea@farm.test', 'x'), (2, 'Cas', 'cas@farm.test', 'x');
  INSERT INTO farms (id, name, slug, user_id) VALUES (1, 'Hof Bea', 'hof-bea', 1), (2, 'Hof Cas', 'hof-cas', 2), (3, 'Nobody''s', 'nobodys', NULL);
`)
db.close()

// A refused delivery is a failure, and leaves the digest unmarked for the retry.
await assert.rejects(refusingDelivery(() => run(SendWeeklyHoldingDigest)), /2 weekly digest/, 'refused digests fail the job, so the queue retries them')
assert.equal(CaptureEmailDriver.count(), 0)

const first = await run(SendWeeklyHoldingDigest)
assert.deepEqual(first, { composedCount: 2, sentCount: 2, failedCount: 0 }, 'the retry sends what the refused run did not')
assert.deepEqual(CaptureEmailDriver.all().map(m => String(m.to)).sort(), ['bea@farm.test', 'cas@farm.test'])
assert(CaptureEmailDriver.all().every(m => String(m.html).length > 0 && String(m.subject).length > 0), 'every digest has a subject and a body')

const second = await run(SendWeeklyHoldingDigest)
assert.deepEqual(second, { composedCount: 0, sentCount: 0, failedCount: 0 }, 'a rerun in the same week sends nothing')
assert.equal(CaptureEmailDriver.count(), 2)

// An owner without an address fails that holding and leaves it unmarked.
const owners = new Database(privateDatabase, { readwrite: true })
owners.exec(`
  INSERT INTO users (id, name, email, password) VALUES (3, 'Dirk', '', 'x');
  INSERT INTO farms (id, name, slug, user_id) VALUES (4, 'Hof Dirk', 'hof-dirk', 3);
`)
owners.close()
assert.deepEqual(await run(SendWeeklyHoldingDigest), { composedCount: 1, sentCount: 0, failedCount: 1 })
assert.deepEqual(await run(SendWeeklyHoldingDigest), { composedCount: 1, sentCount: 0, failedCount: 1 }, 'the unsent digest is retried')
assert.equal(CaptureEmailDriver.count(), 2)

console.log(JSON.stringify({ oracle: 'mail-jobs', welcomeHasBody: true, digestOncePerWeek: true, missingAddressRetried: true }))
