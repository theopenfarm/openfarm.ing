import assert from 'node:assert/strict'
import { Database } from 'bun:sqlite'
import process from 'node:process'
import { database } from '@stacksjs/config'

const privateDatabase = process.env.DB_DATABASE_PATH
assert(privateDatabase, 'Private database path is required')
assert.equal(database.connections?.sqlite.database, privateDatabase, 'Private database admission')

/**
 * `buddy security:ops`, as an operator runs it. Its one guard is that the
 * demonstration baseline (`--seed`: sensors, a perimeter, passes) never lands
 * on a production holding.
 */
const seed = new Database(privateDatabase, { readwrite: true })
seed.exec(`INSERT INTO farms(id, name, slug) VALUES (1, 'Home farm', 'home')`)
const counts = () => seed.query('SELECT (SELECT COUNT(*) FROM security_sensors) AS sensors, (SELECT COUNT(*) FROM perimeter_zones) AS zones').get() as { sensors: number, zones: number }

function securityOps(args: string[], env: Record<string, string> = {}): { exitCode: number, output: string } {
  const result = Bun.spawnSync([process.execPath, '--no-install', '--no-env-file', 'node_modules/@stacksjs/buddy/dist/cli.js', 'security:ops', ...args], { env: { ...process.env, ...env }, stdout: 'pipe', stderr: 'pipe', timeout: 120_000 })
  return { exitCode: result.exitCode ?? -1, output: `${result.stdout.toString()}${result.stderr.toString()}` }
}

for (const env of [{ APP_ENV: 'production' }, { NODE_ENV: 'production' }] as Record<string, string>[]) {
  const run = securityOps(['--seed'], env)
  assert.equal(run.exitCode, 1, `${JSON.stringify(env)}: --seed refused`)
  assert(run.output.includes('Refusing --seed in production'), run.output.slice(-300))
  assert.deepEqual(counts(), { sensors: 0, zones: 0 }, `${JSON.stringify(env)}: nothing seeded`)
}

let run = securityOps(['--seed'], { APP_ENV: 'local' })
assert.equal(run.exitCode, 0, run.output.slice(-500))
const seeded = counts()
assert(seeded.sensors > 0 && seeded.zones === 1, 'the baseline is seeded outside production')

// Without --seed it runs the drills, the purge and the heartbeat check and writes no baseline.
run = securityOps([], { APP_ENV: 'production' })
assert.equal(run.exitCode, 0, run.output.slice(-500))
assert(run.output.includes('Security ops complete'), run.output.slice(-300))
assert.deepEqual(counts(), seeded)

seed.close()
console.log(JSON.stringify({ oracle: 'security-ops', productionSeedRefused: true }))
