import assert from 'node:assert/strict'
import { Database } from 'bun:sqlite'
import process from 'node:process'
import { database } from '@stacksjs/config'
import { serverResponse } from '@stacksjs/router'
import { injectGlobalAutoImports } from '@stacksjs/server'
import { recordScheduledJobHeartbeat, SCHEDULED_JOB_CADENCE_MS } from '../../app/Support/notifications/dispatcher'
import { opsKvDelete } from '../../app/Support/sqlite-kv'

const privateDatabase = process.env.DB_DATABASE_PATH
assert(privateDatabase, 'Private database path is required')
assert.equal(database.connections?.sqlite.database, privateDatabase, 'Private database admission')

await injectGlobalAutoImports()
const db = new Database(privateDatabase, { readwrite: true })

async function probe(name: 'ready' | 'jobs'): Promise<{ http: number, body: any }> {
  const response = await serverResponse(new Request(`http://localhost:3000/api/health/${name}`))
  return { http: response.status, body: await response.json() }
}
const ready = async () => {
  const { http, body } = await probe('ready')
  return [http, body.status, ...body.checks.filter((check: any) => ['scheduled_jobs', 'queue_worker'].includes(check.name)).map((check: any) => check.status)]
}
const jobs = async () => {
  const { http, body } = await probe('jobs')
  return [http, body.status, body.scheduler, body.queueWorker, body.jobs.filter((job: any) => job.status !== 'ok').map((job: any) => `${job.name} ${job.status}`).join(', ')]
}
const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000)
function everyJobRan(): void {
  for (const name of Object.keys(SCHEDULED_JOB_CADENCE_MS))
    recordScheduledJobHeartbeat(name, 'ok')
}
function workerReported(secondsAgo: number): void {
  const heartbeatAt = Date.now() - secondsAgo * 1000
  db.exec('DELETE FROM queue_workers')
  db.query('INSERT INTO queue_workers(worker_id, snapshot, heartbeat_at) VALUES (?, ?, ?)').run('worker-1', JSON.stringify({
    worker: { id: 'worker-1', queue: 'emails,default', status: 'idle', processedCount: 0, failedCount: 0, startedAt: heartbeatAt },
    heartbeatAt,
    activeJobs: 0,
    metrics: { completed: 0, failed: 0, throughputPerMinute: 0, averageDuration: 0 },
  }), heartbeatAt)
}

// A server that has run nothing yet passes the deploy's probe and says what is
// missing; the monitor's probe fails until the work has started.
assert.deepEqual(await ready(), [200, 'degraded', 'degraded', 'degraded'])
const fresh = await jobs()
assert.deepEqual(fresh.slice(0, 4), [503, 'fail', 'stopped', 'stopped'])

everyJobRan()
workerReported(5)
assert.deepEqual(await jobs(), [200, 'ok', 'running', 'running', ''])
assert.deepEqual((await ready()).slice(2), ['ok', 'ok'])

// One failed run, or a job not due for the first time yet, is not an outage.
recordScheduledJobHeartbeat('CheckSecurityExpiries', 'failed', 'secret detail')
assert(opsKvDelete('ops:heartbeat', 'RunSecurityReadinessDrill'))
assert.deepEqual(await jobs(), [200, 'degraded', 'running', 'running', 'CheckSecurityExpiries failed, RunSecurityReadinessDrill never_run'])
assert(!JSON.stringify([await probe('jobs'), await probe('ready')]).includes('secret detail'), 'a public probe never shows why a job failed')

// One job no longer coming round, with the scheduler alive.
everyJobRan()
recordScheduledJobHeartbeat('PurgeExpiredSecurityClips', 'ok', undefined, minutesAgo(180))
assert.deepEqual(await jobs(), [503, 'fail', 'running', 'running', 'PurgeExpiredSecurityClips overdue'])

// The scheduler dies: every job last reported ok, and stays that way.
for (const name of Object.keys(SCHEDULED_JOB_CADENCE_MS))
  recordScheduledJobHeartbeat(name, 'ok', undefined, minutesAgo(20))
assert.deepEqual((await jobs()).slice(0, 4), [503, 'fail', 'stopped', 'running'])
assert.deepEqual(await ready(), [200, 'degraded', 'degraded', 'ok'], 'the release is not rolled back for it')

// The worker dies.
everyJobRan()
workerReported(120)
assert.deepEqual(await jobs(), [503, 'fail', 'running', 'stopped', ''])
assert.deepEqual(await ready(), [200, 'degraded', 'ok', 'degraded'])

// Its table cannot be read: not knowing is not fine.
db.exec('ALTER TABLE queue_workers RENAME TO queue_workers_gone')
assert.deepEqual((await jobs()).slice(0, 4), [503, 'fail', 'unknown', 'unknown'])
const unknown = await probe('ready')
assert.deepEqual([unknown.http, unknown.body.status], [200, 'degraded'])
db.close()

console.log(JSON.stringify({ oracle: 'background-health', deadSchedulerSeen: true, deadWorkerSeen: true, freshServerReady: true }))
process.exit(0)
