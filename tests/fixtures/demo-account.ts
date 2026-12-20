import assert from 'node:assert/strict'
import { Database } from 'bun:sqlite'
import { database } from '@stacksjs/config'

const privateDatabase = process.env.DB_DATABASE_PATH
assert(privateDatabase, 'Private database path is required')
assert.equal(database.connections?.sqlite.database, privateDatabase, 'Private database admission')

function demoAccount(...args: string[]): string {
  const result = Bun.spawnSync([process.execPath, '--no-install', '--no-env-file', 'node_modules/@stacksjs/buddy/dist/cli.js', 'demo:account', 'demo@farm.test', ...args], { env: process.env, stdout: 'pipe', stderr: 'pipe' })
  const output = result.stdout.toString() + result.stderr.toString()
  assert.equal(result.exitCode, 0, output.slice(-2000))
  return output
}

const db = new Database(privateDatabase, { readwrite: true })
db.exec(`
  INSERT INTO users(id, name, email, password) VALUES (1, 'Demo', 'demo@farm.test', 'x');
  INSERT INTO farms(id, name, slug) VALUES (1, 'Quiet farm', 'quiet'), (2, 'Busy farm', 'busy');
  INSERT INTO fields(id, farm_id, name, slug, crop, hectares) VALUES (1, 2, 'Top', 'top', 'wheat', 5);
  INSERT INTO missions(farm_id, field_id, purpose, status) VALUES (2, 1, 'scouting', 'complete'), (2, 1, 'scouting', 'complete');
`)
const owners = () => db.query('SELECT id, user_id FROM farms ORDER BY id').all().map((r: any) => [Number(r.id), r.user_id == null ? null : Number(r.user_id)])

// A dry run names the holding it would attach and attaches nothing.
const dry = demoAccount('--dry-run')
assert.match(dry, /would hold Busy farm \(2 flights\)/)
assert.match(dry, /nothing changed/)
assert.deepEqual(owners(), [[1, null], [2, null]])

// The real run attaches the busiest unowned farm.
demoAccount()
assert.deepEqual(owners(), [[1, null], [2, 1]])

// A dry detach reports what it would release and keeps it.
assert.match(demoAccount('--detach', '--dry-run'), /would release 1 holding/)
assert.deepEqual(owners(), [[1, null], [2, 1]])
demoAccount('--detach')
assert.deepEqual(owners(), [[1, null], [2, null]])

db.close()
console.log(JSON.stringify({ oracle: 'demo-account', dryRunChangesNothing: true, attachesBusiest: true, dryDetachKeeps: true }))
