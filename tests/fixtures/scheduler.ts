import assert from 'node:assert/strict'
import process from 'node:process'
import { runScheduler, Schedule } from '@stacksjs/scheduler'

/**
 * Everything the production scheduler would run: app/Scheduler.ts, then the
 * framework's own maintenance, which must not add its own backup and monthly
 * restore test beside the app's.
 */
process.env.DB_BACKUP_DESTINATION = 's3://test-backups/farm/'
await runScheduler({ exitOnInterrupt: false })

const jobs = Schedule.listJobs()
const patterns = (command: RegExp) => jobs.filter(job => command.test(job.name)).map(job => job.pattern)
assert.deepEqual(patterns(/\bdb:backup\b/), ['15 4 * * *'], JSON.stringify(jobs))
assert.deepEqual(patterns(/\bdb:restore-test\b/), ['0 5 * * *'], JSON.stringify(jobs))
// Offsite, nights and deploys are kept apart, and it is the offsite copy that is restored.
assert.ok(jobs.some(job => job.name.endsWith(' db:backup --destination s3://test-backups/farm/nightly')), JSON.stringify(jobs))
assert.ok(jobs.some(job => job.name.endsWith(' db:restore-test --from s3://test-backups/farm/nightly/latest')), JSON.stringify(jobs))

console.log(JSON.stringify({ oracle: 'scheduler', jobs: jobs.length }))
process.exit(0)
