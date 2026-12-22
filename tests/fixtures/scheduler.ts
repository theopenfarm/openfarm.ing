import assert from 'node:assert/strict'
import process from 'node:process'
import { runScheduler, Schedule } from '@stacksjs/scheduler'

/**
 * Everything the production scheduler would run: app/Scheduler.ts, then the
 * framework's own maintenance, which must not add its monthly restore test
 * beside the app's daily one.
 */
await runScheduler({ exitOnInterrupt: false })

const jobs = Schedule.listJobs()
const patterns = (command: RegExp) => jobs.filter(job => command.test(job.name)).map(job => job.pattern)
assert.deepEqual(patterns(/\bdb:backup$/), ['30 2 * * *'], JSON.stringify(jobs))
assert.deepEqual(patterns(/\bdb:restore-test$/), ['0 5 * * *'], JSON.stringify(jobs))

console.log(JSON.stringify({ oracle: 'scheduler', jobs: jobs.length }))
process.exit(0)
