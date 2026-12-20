import assert from 'node:assert/strict'
import { Database } from 'bun:sqlite'
import process from 'node:process'
import { database } from '@stacksjs/config'
import { buildProjectCycloneDxSbom } from '../../app/Support/security/cra-sbom-slsa'

const privateDatabase = process.env.DB_DATABASE_PATH
assert(privateDatabase, 'Private database path is required')
assert.equal(database.connections?.sqlite.database, privateDatabase, 'Private database admission')

/**
 * The ops reports an operator runs, through buddy, on a holding with nothing
 * wrong. ops:readiness is the gate before a deploy, so it must also refuse a
 * production environment that lacks its signing keys.
 */
const seed = new Database(privateDatabase, { readwrite: true })
seed.exec(`INSERT INTO farms(id, name, slug) VALUES (1, 'Home farm', 'home')`)
seed.close()

// Everything the production posture reads, pinned so a developer's shell cannot change the outcome.
const POSTURE = {
  DEBUG: 'false',
  APP_DEBUG: 'false',
  OPENFARM_FIRMWARE_TRUSTED_PUBKEY_PEM: '',
  OPENFARM_AUDIT_SIGNING_PRIVATE_KEY_PEM: '',
  OPENFARM_ENTITLEMENT_PRIVATE_KEY_PEM: '',
  OPENFARM_ISOXML_SIGNING_PRIVATE_KEY_PEM: '',
}

function buddy(command: string, env: Record<string, string> = {}): { exitCode: number, output: string } {
  const result = Bun.spawnSync([process.execPath, '--no-install', '--no-env-file', 'node_modules/@stacksjs/buddy/dist/cli.js', command], { env: { ...process.env, ...POSTURE, ...env }, stdout: 'pipe', stderr: 'pipe', timeout: 120_000 })
  return { exitCode: result.exitCode ?? -1, output: `${result.stdout.toString()}${result.stderr.toString()}` }
}

const expectations: Record<string, RegExp> = {
  'ops:audit': /\[ops:audit\] Completed across 1 holding\(s\): 0 finding\(s\) \(0 critical\)/,
  'ops:readiness': /\[ops:readiness\] SLO=100% \(healthy\), security\.txt=\d+d, prodPosture=PASS, ktBroken=0, aiPendingHitl=0/,
  'ops:slo-siem': /\[ops:slo-siem\] farm 1 OCSF events=0 sha256=/,
  'ops:resilience': /\[ops:resilience\] farm 1 grade=C score=\d+\/100/,
  'ops:sbom': new RegExp(`\\[ops:sbom\\] CycloneDX 1\\.5 application=openfarming@\\S+ components=${buildProjectCycloneDxSbom().components.length} `),
}
for (const [command, line] of Object.entries(expectations)) {
  const run = buddy(command)
  assert.equal(run.exitCode, 0, `${command} exits cleanly: ${run.output.slice(-400)}`)
  assert.match(run.output, line, command)
}

// The deploy gate fails a production environment without its signing keys.
const gate = buddy('ops:readiness', { NODE_ENV: 'production' })
assert.equal(gate.exitCode, 1, gate.output.slice(-400))
assert.match(gate.output, /prodPosture=FAIL/)
assert.match(gate.output, /Readiness gate FAILED/)

console.log(JSON.stringify({ oracle: 'ops-commands', commands: Object.keys(expectations).length }))
