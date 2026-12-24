import assert from 'node:assert/strict'
import { Database } from 'bun:sqlite'
import { database, email } from '@stacksjs/config'
import { CaptureEmailDriver } from '@stacksjs/email'
import SendWeeklyHoldingDigest from '../../app/Jobs/SendWeeklyHoldingDigest'
import SendWelcomeEmail from '../../app/Jobs/SendWelcomeEmail'
import { configureOperationalStorePath, opsKvCount } from '../../app/Support/sqlite-kv'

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
//    unowned farms, and retries a holding whose owner has no address. Owners
//    who turned it off, and holdings with nothing to report, get none.
const db = new Database(privateDatabase, { readwrite: true })
db.exec(`
  INSERT INTO users (id, name, email, password) VALUES (1, 'Bea', 'bea@farm.test', 'x'), (2, 'Cas', 'cas@farm.test', 'x');
  INSERT INTO farms (id, name, slug, user_id) VALUES (1, 'Hof Bea', 'hof-bea', 1), (2, 'Hof Cas', 'hof-cas', 2), (3, 'Nobody''s', 'nobodys', NULL);
  INSERT INTO users (id, name, email, password) VALUES (5, 'Eva', 'eva@farm.test', 'x'), (6, 'Fay', 'fay@farm.test', 'x');
  INSERT INTO farms (id, name, slug, user_id) VALUES (5, 'Hof Eva', 'hof-eva', 5), (6, 'Hof Fay', 'hof-fay', 6);
  INSERT INTO account_preferences (user_id, locale, weekly_digest) VALUES (1, 'de', 1), (5, 'en', 0);
`)
/** One flight this week with a finding still open, so there is something to report. */
function openDetection(on: Database, farmId: number) {
  on.exec(`
    INSERT INTO fields (id, farm_id, name, slug, crop, status, hectares) VALUES (${farmId}, ${farmId}, 'Top Ten', 'top-ten-${farmId}', 'Wheat', 'active', 4);
    INSERT INTO missions (id, farm_id, field_id, purpose, status, flown_at) VALUES (${farmId}, ${farmId}, ${farmId}, 'targeted-weed-control', 'complete', '${new Date(Date.now() - 86_400_000).toISOString()}');
    INSERT INTO detections (farm_id, mission_id, field_id, kind, label, status) VALUES (${farmId}, ${farmId}, ${farmId}, 'weed', 'Thistle', 'open');
  `)
}
// Eva has news and wants none; Fay's week has nothing in it.
for (const farmId of [1, 2, 5])
  openDetection(db, farmId)
db.close()

// A refused delivery is a failure, and leaves the digest unmarked for the retry.
await assert.rejects(refusingDelivery(() => run(SendWeeklyHoldingDigest)), /2 weekly digest/, 'refused digests fail the job, so the queue retries them')
assert.equal(CaptureEmailDriver.count(), 0)

const first = await run(SendWeeklyHoldingDigest)
assert.deepEqual(first, { composedCount: 2, sentCount: 2, failedCount: 0 }, 'the retry sends what the refused run did not')
assert.deepEqual(CaptureEmailDriver.all().map(m => String(m.to)).sort(), ['bea@farm.test', 'cas@farm.test'])
assert(CaptureEmailDriver.all().every(m => String(m.html).length > 0 && String(m.subject).length > 0), 'every digest has a subject and a body')
const [toBea, toCas] = ['bea@farm.test', 'cas@farm.test'].map(to => CaptureEmailDriver.all().find(m => String(m.to) === to)!)
assert(String(toBea!.text).includes('Noch offene Funde aus diesen Flügen: 1') && String(toBea!.text).includes('/de/dashboard?farm=1'), 'Bea reads hers in German')
assert(String(toCas!.text).includes('Findings from these flights still open: 1'), 'Cas never chose, and gets English')
assert.equal(toCas!.headers?.['List-Unsubscribe-Post'], 'List-Unsubscribe=One-Click')
assert.match(String(toCas!.headers?.['List-Unsubscribe']), /^<https?:\/\/\S+\/api\/email\/unsubscribe\?token=\S+>$/)
assert.match(String(toCas!.html), /\/unsubscribe\?token=/)

const second = await run(SendWeeklyHoldingDigest)
assert.deepEqual(second, { composedCount: 0, sentCount: 0, failedCount: 0 }, 'a rerun in the same week sends nothing')
assert.equal(CaptureEmailDriver.count(), 2)

// An owner without an address gets none, which no retry can mend: it is noted
// without failing the job, and the holding stays unmarked in case one is added.
const owners = new Database(privateDatabase, { readwrite: true })
owners.exec(`
  INSERT INTO users (id, name, email, password) VALUES (3, 'Dirk', '', 'x');
  INSERT INTO farms (id, name, slug, user_id) VALUES (4, 'Hof Dirk', 'hof-dirk', 3);
`)
openDetection(owners, 4)
owners.close()
assert.deepEqual(await run(SendWeeklyHoldingDigest), { composedCount: 1, sentCount: 0, failedCount: 0 })
assert.deepEqual(await run(SendWeeklyHoldingDigest), { composedCount: 1, sentCount: 0, failedCount: 0 }, 'the unsent digest is looked at again')
assert.equal(CaptureEmailDriver.count(), 2)

// 3. A worker killed between claiming a digest and hearing from the provider.
//    A fresh operational store, so nothing is marked yet; a file, so a trigger
//    can refuse a write to it below.
const crashed = new Database(privateDatabase, { readwrite: true })
crashed.exec('DELETE FROM farms WHERE id = 4')
crashed.close()
configureOperationalStorePath(`${privateDatabase}.ops`)
CaptureEmailDriver.clear()
const send = CaptureEmailDriver.prototype.send
const realNow = Date.now
const recipients = () => CaptureEmailDriver.all().map(m => String(m.to)).sort()
const minutesLater = (minutes: number) => { Date.now = () => realNow() + minutes * 60_000 }

let reachedProvider!: () => void
const atProvider = new Promise<void>((resolve) => { reachedProvider = resolve })
CaptureEmailDriver.prototype.send = () => { reachedProvider(); return new Promise(() => {}) }
void run(SendWeeklyHoldingDigest)
await atProvider
CaptureEmailDriver.prototype.send = send

// The queue hands the job to the next worker at once. The claim is live, so
// that digest waits, the other goes out, and the run fails so it is tried again.
await assert.rejects(run(SendWeeklyHoldingDigest), /1 weekly digest/, 'a live claim fails the job, or the queue would never come back')
assert.deepEqual(recipients(), ['cas@farm.test'], 'a claimed digest is not sent')
minutesLater(14)
await assert.rejects(run(SendWeeklyHoldingDigest), /1 weekly digest/)
assert.equal(CaptureEmailDriver.count(), 1)

// The claim has lapsed: the digest goes out, and the accepted one does not again.
minutesLater(16)
assert.deepEqual(await run(SendWeeklyHoldingDigest), { composedCount: 1, sentCount: 1, failedCount: 0 })
assert.deepEqual(recipients(), ['bea@farm.test', 'cas@farm.test'])
for (const minutes of [32, 60, 24 * 60]) {
  minutesLater(minutes)
  await run(SendWeeklyHoldingDigest)
}
assert.equal(CaptureEmailDriver.count(), 2, 'an accepted digest is never sent twice')

// The queue does come back after a claim has lapsed, whichever early run died,
// and gives up while it is still the same ISO week.
const { tries, backoff } = SendWeeklyHoldingDigest as unknown as { tries: number, backoff: number[] }
assert(backoff.slice(1).reduce((sum, seconds) => sum + seconds, 0) > 15 * 60 && backoff.length === tries - 1)
assert(backoff.reduce((sum, seconds) => sum + seconds, 0) < 6 * 86_400)
Date.now = realNow

// 4. The provider accepts a digest but the sent mark cannot be written: the
//    claim stays, so nothing sends it again at once, and the run writes the
//    mark at its end if the store takes writes again by then.
const unwritable = `${privateDatabase}.unwritable`
configureOperationalStorePath(unwritable)
opsKvCount()
const store = new Database(unwritable, { readwrite: true })
store.exec(`CREATE TRIGGER refuse_mark BEFORE INSERT ON operational_kv_store WHEN NEW.value_json LIKE '%sentAt%' BEGIN SELECT RAISE(ABORT, 'store is full'); END`)
CaptureEmailDriver.clear()
assert.deepEqual(await run(SendWeeklyHoldingDigest), { composedCount: 2, sentCount: 2, failedCount: 0 }, 'accepted is accepted')
await assert.rejects(run(SendWeeklyHoldingDigest), /2 weekly digest/)
assert.equal(CaptureEmailDriver.count(), 2, 'the claim holds back an immediate second copy')

store.exec('DELETE FROM operational_kv_store')
CaptureEmailDriver.clear()
CaptureEmailDriver.prototype.send = async function (this: CaptureEmailDriver, ...args: Parameters<typeof send>) {
  if (CaptureEmailDriver.count() === 1)
    store.exec('DROP TRIGGER refuse_mark')
  return send.apply(this, args)
}
await run(SendWeeklyHoldingDigest)
CaptureEmailDriver.prototype.send = send
store.close()
minutesLater(16)
assert.deepEqual(await run(SendWeeklyHoldingDigest), { composedCount: 0, sentCount: 0, failedCount: 0 }, 'marked late, but before the claim lapsed')
assert.equal(CaptureEmailDriver.count(), 2)
Date.now = realNow

console.log(JSON.stringify({ oracle: 'mail-jobs', welcomeHasBody: true, digestOncePerWeek: true, missingAddressRetried: true, abandonedClaimSent: true }))
