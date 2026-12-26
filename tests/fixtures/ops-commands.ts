import assert from 'node:assert/strict'
import { Database } from 'bun:sqlite'
import process from 'node:process'
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { database } from '@stacksjs/config'
import { appendHoldingKeyTransparency } from '../../app/Support/security/shamir-key-transparency'
import { recordHoldingAudit } from '../../app/Support/security/holding-audit'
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
  'ops:readiness': /\[ops:readiness\] SLO=100% \(no_data\), security\.txt=\d+d, prodPosture=PASS, ktBroken=0, auditBroken=0, complianceNonCompliant=0, unreadable=0, aiPendingHitl=0/,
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

// A holding's damaged Key Transparency log is reported and alerted, and does
// not stop the release that would repair it.
process.env.OPENFARM_OPS_DB_PATH = privateDatabase
appendHoldingKeyTransparency({ farmId: 1, deviceId: 'dock-1', publicKeyMaterial: 'a dock key', action: 'register', actor: 'fixture' })
const damage = new Database(privateDatabase, { readwrite: true })
assert.equal(damage.run(`UPDATE operational_kv_store SET value_json = replace(value_json, 'dock-1', 'dock-2') WHERE namespace = 'holding_key_transparency'`).changes, 1, 'one log was damaged')
damage.close()
const mailDir = mkdtempSync(join(tmpdir(), 'open-farming-ops-alert-'))
try {
  // Outside the test environment, where mail is written out as an operator's local run would.
  const broken = buddy('ops:readiness', { APP_ENV: 'local', NODE_ENV: 'development', BUN_ENV: '', MAIL_MAILER: 'log', LOG_MAIL_DIR: mailDir, OPS_ALERT_EMAIL: 'ops@farm.test, second@farm.test' })
  assert.equal(broken.exitCode, 0, `a broken log does not fail the gate: ${broken.output.slice(-600)}`)
  assert.match(broken.output, /ktBroken=1/)
  assert.match(broken.output, /Key Transparency log BROKEN for farm\(s\) 1/)
  const mails = readdirSync(mailDir).map(name => readFileSync(join(mailDir, name), 'utf8'))
  assert.equal(mails.length, 1, `one alert was mailed: ${broken.output.slice(-600)}`)
  assert.match(mails[0]!, /ops@farm\.test, second@farm\.test/)
  assert.match(mails[0]!, /Key Transparency log broken for 1 holding/)
}
finally {
  rmSync(mailDir, { recursive: true, force: true })
}

// Nor does a damaged AI Act ledger, and it hides nothing about another holding.
const second = new Database(privateDatabase, { readwrite: true })
second.exec(`INSERT INTO farms(id, name, slug) VALUES (2, 'Hill farm', 'hill')`)
second.exec(`INSERT INTO operational_kv_store(namespace, item_key, value_json, updated_at) VALUES ('holding_ai_act_ledger', '1', '[null]', '')`)
second.close()
recordHoldingAudit(2, { actor: 'fixture', action: 'fixture.recorded', target: 'gate', outcome: 'allow' })
const forged = new Database(privateDatabase, { readwrite: true })
assert.equal(forged.run(`UPDATE operational_kv_store SET value_json = replace(value_json, 'fixture.recorded', 'fixture.forged') WHERE namespace = 'holding_audit_feed' AND item_key = '2'`).changes, 1, 'one audit log was forged')
forged.close()
const ledgerMailDir = mkdtempSync(join(tmpdir(), 'open-farming-ops-alert-'))
try {
  const damaged = buddy('ops:readiness', { APP_ENV: 'local', NODE_ENV: 'development', BUN_ENV: '', MAIL_MAILER: 'log', LOG_MAIL_DIR: ledgerMailDir, OPS_ALERT_EMAIL: 'ops@farm.test' })
  assert.equal(damaged.exitCode, 0, `a damaged ledger does not fail the gate: ${damaged.output.slice(-600)}`)
  assert.match(damaged.output, /auditBroken=1, complianceNonCompliant=1, unreadable=1/)
  assert.match(damaged.output, /UNREADABLE for farm\(s\) 1\./)
  const mails = readdirSync(ledgerMailDir).map(name => readFileSync(join(ledgerMailDir, name), 'utf8')).join('\n')
  assert.match(mails, /compliance records unreadable for 1 holding/)
  assert.match(mails, /Holding audit hash chain broken for 1 holding/)
}
finally {
  rmSync(ledgerMailDir, { recursive: true, force: true })
}

console.log(JSON.stringify({ oracle: 'ops-commands', commands: Object.keys(expectations).length }))
