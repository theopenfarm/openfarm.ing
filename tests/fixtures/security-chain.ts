import assert from 'node:assert/strict'
import { Database } from 'bun:sqlite'
import process from 'node:process'
import { database } from '@stacksjs/config'
import { auditAllSecurityChains } from '../../app/Commands/SecurityVerifyChain'
import { ingestSecurityTriggers, purgeExpiredIncidents, respondToIncident } from '../../app/Support/security/incidents'

const privateDatabase = process.env.DB_DATABASE_PATH
assert(privateDatabase, 'Private database path is required')
assert.equal(database.connections?.sqlite.database, privateDatabase, 'Private database admission')

/**
 * The incident hash chains, written by the app's own code and then tampered
 * with in each way the audit is there to catch. The audit runs nightly from
 * the integrity job and on demand as `buddy security:verify-chain`, whose exit
 * code is what an operator's alerting reads.
 */
const seed = new Database(privateDatabase, { readwrite: true })
seed.exec(`
  INSERT INTO users(id, name, email, password) VALUES (1, 'Owner', 'owner@farm.test', 'x');
  INSERT INTO farms(id, user_id, name, slug) VALUES (1, 1, 'Home farm', 'home'), (2, NULL, 'Next door', 'next-door');
  INSERT INTO fields(id, farm_id, name, slug, crop, hectares) VALUES (1, 1, 'Paddock', 'paddock', 'grass', 8), (2, 2, 'Theirs', 'theirs', 'grass', 8);
`)
const signal = (zoneLabel: string) => ({ signals: [{ sensorName: 'Yard gate', kind: 'gate_contact' as const, zoneLabel, subject: 'human', confidence: 0.92 }] })
const start = new Date('2026-06-01T02:00:00Z')
const at = (minutes: number) => new Date(start.getTime() + minutes * 60_000)
const incidents: number[] = []
for (const [farm, zone, minutes] of [[1, 'Yard', 0], [1, 'Lane', 1], [1, 'Barn', 2], [2, 'Their yard', 0]] as const) {
  const result = await ingestSecurityTriggers(farm, signal(zone), at(minutes))
  assert(result.ok, `incident in ${zone} recorded`)
  incidents.push(Number(result.incident.id))
}
// The holding has a control room to call; its host never resolves.
seed.exec(`INSERT INTO security_permits(farm_id, control_room_webhook_url) VALUES (1, 'https://control-room.invalid/alarm')`)
// A response is logged on the incident without breaking its link.
const responded = await respondToIncident([1], incidents[1]!, 'escalate_control_room', 1, { note: 'Called the neighbour' }, at(3))
assert(responded.ok, 'response recorded')

// Responses follow the incident's state: an escalated incident is resolved, not dismissed,
// and a closed one takes nothing more, so no drone is sent to it.
const noReason = await respondToIncident([1], incidents[0]!, 'dismiss', 1, {}, at(4))
assert(!noReason.ok && noReason.status === 422, 'a dismissal needs a reason')
const notDismissed = await respondToIncident([1], incidents[1]!, 'dismiss', 1, { feedbackLabel: 'wildlife' }, at(4))
assert(!notDismissed.ok && notDismissed.status === 409, 'an escalated incident is not dismissed')
const lights = await respondToIncident([1], incidents[1]!, 'floodlights', 1, {}, at(4))
assert(lights.ok && lights.status === 'escalated', 'floodlights leave it escalated')
const resolved = await respondToIncident([1], incidents[1]!, 'resolve', 1, {}, at(5))
assert(resolved.ok && resolved.status === 'resolved', 'resolved')
const lateDrone = await respondToIncident([1], incidents[1]!, 'verify_drone', 1, {}, at(6))
assert(!lateDrone.ok && lateDrone.status === 409, 'a resolved incident takes no drone')
const otherFarm = await respondToIncident([1], incidents[3]!, 'acknowledge', 1, {}, at(6))
assert(!otherFarm.ok && otherFarm.status === 404, 'another holding\'s incident is not found')

// Responses at the same moment are all kept in the log.
const burst = await Promise.all(['acknowledge', 'floodlights', 'siren', 'verify_rover'].map(action => respondToIncident([1], incidents[2]!, action, 1, {}, at(7))))
assert(burst.every(result => result.ok), 'every concurrent response lands')
const burstLog = JSON.parse(String((seed.query('SELECT response_log FROM security_incidents WHERE id = ?').get(incidents[2]!) as { response_log: string }).response_log)) as { action: string }[]
const responses = new Set(['acknowledge', 'floodlights', 'siren', 'verify_rover'])
assert.deepEqual(burstLog.map(entry => entry.action).filter(action => responses.has(action)).sort(), [...responses].sort(), 'no response overwrote another')

function verifyChain(): { exitCode: number, output: string } {
  const result = Bun.spawnSync([process.execPath, '--no-install', '--no-env-file', 'node_modules/@stacksjs/buddy/dist/cli.js', 'security:verify-chain'], { env: process.env, stdout: 'pipe', stderr: 'pipe', timeout: 120_000 })
  return { exitCode: result.exitCode ?? -1, output: `${result.stdout.toString()}${result.stderr.toString()}` }
}
// eslint-disable-next-line pickier/no-unused-vars
const rows = () => seed.query('SELECT * FROM security_incidents ORDER BY id').all() as Record<string, unknown>[]
const pristine = rows()

async function expectBroken(change: string, sql: string, expected: Array<[number, string[]]>): Promise<void> {
  seed.exec(sql)
  const audit = await auditAllSecurityChains()
  assert.equal(audit.brokenLinks, expected.length, `${change}: ${expected.length} broken link(s)`)
  // Each broken incident is named, with what is wrong with it.
  assert.deepEqual(audit.broken.map(row => [row.incidentId, row.reasons]), expected, change)
  const run = verifyChain()
  assert.equal(run.exitCode, 1, `${change}: security:verify-chain fails`)
  assert(run.output.includes('Chain verification FAILED'), run.output.slice(-300))
  for (const [incident] of expected)
    assert(run.output.includes(`holding 1, incident ${incident}:`), `${change}: the command names incident ${incident}\n${run.output.slice(-600)}`)
  // Put every row back exactly as written.
  seed.exec('DELETE FROM security_incidents')
  const columns = Object.keys(pristine[0]!)
  const insert = seed.prepare(`INSERT INTO security_incidents (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`)
  for (const row of pristine)
    insert.run(...columns.map(column => row[column] as string | number | null))
}

// Untouched, every link holds, on both holdings.
let audit = await auditAllSecurityChains()
assert.deepEqual(audit, { farmsChecked: 2, incidentsChecked: 4, brokenLinks: 0, broken: [] })
let run = verifyChain()
assert.equal(run.exitCode, 0, run.output)
assert(run.output.includes('Chain verification OK: 4 incident(s)'), run.output.slice(-300))

// Each kind of tampering is caught.
const [first, second, third] = incidents
const playedDown = pristine[0]!.severity === 'low' ? 'medium' : 'low'
await expectBroken('a severity changed', `UPDATE security_incidents SET severity = '${playedDown}' WHERE id = ${first}`, [[first!, ['payload']]])
await expectBroken('a trigger rewritten', `UPDATE security_incidents SET fused_triggers = REPLACE(fused_triggers, 'human', 'deer') WHERE id = ${second}`, [[second!, ['payload']]])
await expectBroken('an incident deleted from the middle', `DELETE FROM security_incidents WHERE id = ${second}`, [[third!, ['link']]])
// A forged link also breaks the hash its contents were sealed with.
await expectBroken('a link pointed elsewhere', `UPDATE security_incidents SET prev_hash = '${'0'.repeat(64)}' WHERE id = ${third}`, [[third!, ['link', 'payload']]])
// The row itself, and the next one, whose link no longer leads anywhere.
await expectBroken('a hash that is not a hash', `UPDATE security_incidents SET evidence_sha256 = 'not-a-hash' WHERE id = ${first}`, [[first!, ['malformed_hash']], [second!, ['link']]])

// A retention purge keeps the chain: its receipt is checked in place of the payload.
const purge = await purgeExpiredIncidents(new Date('2027-06-01T02:00:00Z'))
assert(purge.purged > 0, 'expired incidents purged')
audit = await auditAllSecurityChains()
assert.equal(audit.brokenLinks, 0, 'a purged chain still verifies')
seed.exec(`UPDATE security_incidents SET purge_receipt_sha256 = '${'f'.repeat(64)}' WHERE purged_at IS NOT NULL AND id = (SELECT MIN(id) FROM security_incidents WHERE purged_at IS NOT NULL)`)
audit = await auditAllSecurityChains()
assert.equal(audit.brokenLinks, 1, 'a forged purge receipt is caught')
run = verifyChain()
assert.equal(run.exitCode, 1, run.output)

seed.close()
console.log(JSON.stringify({ oracle: 'security-chain', incidents: 4, tamperings: 6 }))
