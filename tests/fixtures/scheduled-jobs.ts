import assert from 'node:assert/strict'
import { Database } from 'bun:sqlite'
import { rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import process from 'node:process'
import { database, email } from '@stacksjs/config'
import { CaptureEmailDriver } from '@stacksjs/email'
import { startProcessor, stopProcessor } from '@stacksjs/queue'
import { Schedule } from '@stacksjs/scheduler'
import { lockFileName } from '@stacksjs/scheduler/scheduler-lock'
import MonitorHerdDrives from '../../app/Jobs/MonitorHerdDrives'
import registerSchedule from '../../app/Scheduler'
import { timeLimit } from '../../app/Support/job-time-limit'
import { getScheduledJobHeartbeats, recordScheduledJobHeartbeat, SCHEDULED_JOB_CADENCE_MS, scheduledJobHealth } from '../../app/Support/notifications/dispatcher'
import { recentHoldingEvents } from '../../app/Support/realtime/stream-hub'

const privateDatabase = process.env.DB_DATABASE_PATH
assert(privateDatabase, 'Private database path is required')
assert.equal(database.connections?.sqlite.database, privateDatabase, 'Private database admission')
assert.equal(email.default, 'capture', 'mail is captured, not sent')

const locks = process.env.SCHEDULE_LOCKS
assert(locks, 'A private lock directory is required')
const scheduler = Schedule as unknown as { lockDir: string, stateFile: string, historyFile: string, jobs: Map<string, { stop: () => void }> }
scheduler.lockDir = locks
scheduler.stateFile = join(locks, 'state.json')
scheduler.historyFile = join(locks, 'history.json')

registerSchedule()
// The scheduler starts each job once this turn is over.
await new Promise(resolve => setTimeout(resolve, 0))
const jobs = Schedule.listJobs()
// Only runs asked for here: a real five-minute tick would add its own.
for (const job of scheduler.jobs.values())
  job.stop()
const minutes = (count: number) => count * 60_000

/** Leave the lock a process that died `ageMs` ago would have left. */
function leaveLock(name: string, ageMs: number): void {
  writeFileSync(join(locks!, lockFileName(name)), JSON.stringify({ token: `dead-${name}`, acquiredAt: Date.now() - ageMs, holder: 'gone:1' }))
}
async function ranDespiteLock(name: string, ageMs: number): Promise<boolean> {
  leaveLock(name, ageMs)
  await Schedule.runNow(name)
  return Schedule.getLastRunOutcome(name)?.skipped === false
}

// 1. A crashed run costs a job its next run or two at most, and a lock a
//    running process has just taken is respected.
// The backup and its restore test are commands: they leave no heartbeat and report their own failure.
const [commands, appJobs] = [jobs.filter(job => job.name.includes(' ')), jobs.filter(job => !job.name.includes(' '))]
assert.deepEqual(commands.map(job => job.name.split(' ').pop()).sort(), ['db:backup', 'db:restore-test'])
assert.deepEqual(appJobs.map(job => job.name).sort(), Object.keys(SCHEDULED_JOB_CADENCE_MS).sort())
for (const [name, cadence] of Object.entries(SCHEDULED_JOB_CADENCE_MS)) {
  assert.equal(await ranDespiteLock(name, minutes(1)), false, `${name} leaves a run in another process alone`)
  const later = Math.max(cadence - minutes(1), minutes(11))
  assert.equal(await ranDespiteLock(name, later), true, `${name} runs again ${later / 60_000} minutes after a crash`)
}

// A job gives up by itself while its lock still stands, so a run that hangs
// costs the job one run or two and never stands beside another process's.
for (const { name } of appJobs) {
  const { default: job } = await import(`../../app/Jobs/${name}.ts`) as { default: { middleware?: Array<{ minutes?: number }> } }
  const limit = job.middleware?.find(entry => entry.minutes)?.minutes
  assert(limit, `${name} has a time limit`)
  assert.equal(await ranDespiteLock(name, minutes(limit)), false, `${name} gives up before its lock expires`)
  rmSync(join(locks, lockFileName(name)), { force: true })
}
for (const { name } of commands)
  assert.match(name, /\/timeout --kill-after=30s 55m /, 'a hanging backup is stopped')

// And a run that hung is followed by the next one.
const { handle, middleware } = MonitorHerdDrives
recordScheduledJobHeartbeat('MonitorHerdDrives', 'ok', undefined, new Date(Date.now() - minutes(3)))
MonitorHerdDrives.middleware = [timeLimit(0.001)]
MonitorHerdDrives.handle = () => new Promise(() => {})
await assert.rejects(Schedule.runNow('MonitorHerdDrives'), /did not finish within/)
const hung = scheduledJobHealth().find(job => job.jobName === 'MonitorHerdDrives')!
assert.equal(hung.status, 'failed', 'the hung run is reported')
assert.equal(hung.stale, false)
assert.equal(scheduledJobHealth(new Date(Date.now() + minutes(8))).find(job => job.jobName === 'MonitorHerdDrives')?.stale, true, 'and does not count as a run: a job that always hangs becomes overdue')
Object.assign(MonitorHerdDrives, { handle, middleware })
await Schedule.runNow('MonitorHerdDrives')
assert.equal(Schedule.getLastRunOutcome('MonitorHerdDrives')?.skipped, false)

// 2. Nothing is due in the hour the clocks skip or repeat.
for (const job of jobs) {
  const hour = String(job.pattern).trim().split(/\s+/)[1]
  assert.notEqual(hour, '2', `${job.name} runs at ${job.pattern}`)
}

// 3. A drive that stops reporting is raised, and left as it is.
const db = new Database(privateDatabase, { readwrite: true })
const ago = (count: number) => new Date(Date.now() - minutes(count)).toISOString()
db.exec(`
  INSERT INTO users(id, name, email, password) VALUES (1, 'Bea', 'bea@farm.test', 'x'), (2, 'Cas', 'cas@farm.test', 'x');
  INSERT INTO farms(id, name, slug, user_id) VALUES (1, 'Hof Bea', 'hof-bea', 1), (2, 'Hof Cas', 'hof-cas', 2);
  INSERT INTO fields(id, farm_id, name, slug, crop, hectares) VALUES (1, 1, 'Top', 'top', 'grass', 4), (2, 1, 'Low', 'low', 'grass', 4), (3, 2, 'Hill', 'hill', 'grass', 4), (4, 2, 'Burn', 'burn', 'grass', 4);
  INSERT INTO herds(id, farm_id, name, slug, status) VALUES (1, 1, 'Ewes', 'ewes', 'moving'), (2, 1, 'Hoggs', 'hoggs', 'moving'), (3, 2, 'Goats', 'goats', 'moving'), (4, 2, 'Cows', 'cows', 'moving');
  INSERT INTO herd_moves(id, farm_id, herd_id, from_field_id, to_field_id, status, started_at, max_drive_minutes) VALUES
    (1, 1, 1, 1, 2, 'flying', '${ago(31)}', 20), (2, 1, 2, 1, 2, 'flying', '${ago(31)}', 30),
    (3, 2, 3, 3, 4, 'flying', NULL, 20), (4, 2, 4, 3, 4, 'complete', '${ago(90)}', 20);
`)
const stored = () => db.query('SELECT * FROM herd_moves ORDER BY id').all()
const before = stored()
const overdue = (farm: number) => recentHoldingEvents(farm).filter(event => event.event === 'herd_move.overdue').map(event => event.data)
const watch = () => (MonitorHerdDrives.handle as () => Promise<unknown>).call(MonitorHerdDrives)

assert.deepEqual(await watch(), { flying: 3, overdue: 2, failed: 0 })
const started = (before[0] as { started_at: string }).started_at
assert.deepEqual(overdue(1), [{ farm_id: 1, moveId: 1, herdId: 1, startedAt: started }], 'only the drive past its own limit')
assert.deepEqual(overdue(2), [{ farm_id: 2, moveId: 3, herdId: 3, startedAt: null }], 'a drive with no readable start is not taken to be on time')
assert.deepEqual(await watch(), { flying: 3, overdue: 2, failed: 0 }, 'it is raised again until somebody reports the drive')
assert.equal(overdue(1).length, 1, 'and the live feed shows it once')
assert.deepEqual(stored(), before, 'the move is never changed')
assert.equal(getScheduledJobHeartbeats().find(job => job.jobName === 'MonitorHerdDrives')?.status, 'ok')

// The alert reaches each owner by email, once however often it is raised.
assert.deepEqual(CaptureEmailDriver.all().map(mail => String(mail.to)).sort(), ['bea@farm.test', 'cas@farm.test'])
CaptureEmailDriver.clear()

// 4. The weekly digest goes through the queue, whose worker sends it again
//    after an outage: once each, however often it had to try.
db.exec(`
  INSERT INTO missions(uuid, farm_id, field_id, purpose, status, flown_at) VALUES
    ('m1', 1, 1, 'field-mapping', 'complete', '${ago(60)}'), ('m2', 2, 3, 'field-mapping', 'complete', '${ago(60)}');
`)
db.exec('DELETE FROM jobs')
const waiting = () => db.query('SELECT queue, attempts, reserved_at, available_at FROM jobs').all() as { queue: string, attempts: number, reserved_at: number | null, available_at: number }[]
await Schedule.runNow('SendWeeklyHoldingDigest')
assert.deepEqual(waiting().map(job => [job.queue, job.attempts]), [['emails', 0]])
assert.equal(CaptureEmailDriver.count(), 0, 'nothing is sent by the scheduler itself')

async function until(what: string, done: () => boolean): Promise<void> {
  const deadline = Date.now() + 20_000
  while (!done()) {
    if (Date.now() >= deadline) {
      // The worker would keep the process alive past a thrown error.
      console.error(`timed out waiting until ${what}: ${JSON.stringify(waiting())}`)
      process.exit(1)
    }
    await new Promise(resolve => setTimeout(resolve, 25))
  }
}
const send = CaptureEmailDriver.prototype.send
let refuseTo: string | null = 'cas@farm.test'
CaptureEmailDriver.prototype.send = async function (message) {
  return String(message.to) === refuseTo ? { success: false, message: 'Mailbox unavailable', provider: 'capture' } : send.call(this, message)
}
const worker = startProcessor('emails', { pollIntervalMs: 20 })
await until('the first try has failed', () => waiting().some(job => job.attempts === 1 && job.reserved_at === null))
assert.deepEqual(CaptureEmailDriver.all().map(mail => String(mail.to)), ['bea@farm.test'])
const wait = waiting()[0]!.available_at - Date.now() / 1000
assert(wait > 200 && wait < 400, `the first retry waits about five minutes, not ${wait} s`)
refuseTo = null
db.exec('UPDATE jobs SET available_at = 0')
await until('the retry has finished', () => waiting().length === 0)
assert.deepEqual(CaptureEmailDriver.all().map(mail => String(mail.to)), ['bea@farm.test', 'cas@farm.test'], 'the retry sends only what was refused')
assert.equal((db.query('SELECT COUNT(*) AS n FROM failed_jobs').get() as { n: number }).n, 0)
await stopProcessor()
await worker
db.close()

console.log(JSON.stringify({ oracle: 'scheduled-jobs', staleLocksExpire: true, clockChangeSafe: true, overdueDriveRaised: true, digestRetried: true }))
process.exit(0)
