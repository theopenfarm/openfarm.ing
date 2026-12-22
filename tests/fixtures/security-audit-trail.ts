import assert from 'node:assert/strict'
import { Database } from 'bun:sqlite'
import { Auth, authCookieName } from '@stacksjs/auth'
import { database } from '@stacksjs/config'
import { serverResponse } from '@stacksjs/router'
import { injectGlobalAutoImports } from '@stacksjs/server'
import { listHoldingAudit } from '../../app/Support/security/holding-audit'
import { noteCredentialCheck } from '../../app/Support/step-up'
import { grantFarmTeamAccess } from '../../app/Support/team/access'

const privateDatabase = process.env.DB_DATABASE_PATH
assert(privateDatabase, 'Private database path is required')
assert.equal(database.connections?.sqlite.database, privateDatabase, 'Private database admission')
await injectGlobalAutoImports()

const seed = new Database(privateDatabase, { readwrite: true })
seed.exec(`
  INSERT INTO users(id, name, email, password, email_verified_at) VALUES (1, 'Owner', 'owner@farm.test', 'x', '2026-01-01 00:00:00'), (2, 'Helper', 'helper@farm.test', 'x', '2026-01-01 00:00:00');
  INSERT INTO farms(id, user_id, name, slug) VALUES (1, 1, 'Home farm', 'home'), (2, 1, 'Hill farm', 'hill');
  INSERT INTO security_incidents(id, uuid, farm_id, threat_kind, subject, severity, status, zone_label, summary) VALUES (1, 'i1', 2, 'intruder', 'person', 'high', 'open', 'Yard', 'Someone at the gate'),
    (2, 'i2', 2, 'predator', 'wolf', 'high', 'open', 'Hill paddock', 'A wolf at the fence');
`)
assert(grantFarmTeamAccess({ farmId: 2, email: 'helper@farm.test', displayName: 'Helper', role: 'co_manager', invitedByUserId: 1 }).ok)
const cookies = await Promise.all([1, 2].map(async id => `${authCookieName()}=${String((await Auth.loginUsingId(id))!.token)}`))

async function send(user: 1 | 2, path: string, body?: Record<string, unknown>) {
  const response = await serverResponse(new Request(`http://localhost${path}`, {
    method: body ? 'POST' : 'GET',
    headers: { 'Accept': 'application/json', 'Content-Type': 'application/json', 'Origin': 'http://localhost', 'X-Forwarded-For': '203.0.113.77', 'Cookie': cookies[user - 1]! },
    body: body ? JSON.stringify(body) : undefined,
  }))
  assert(response instanceof Response)
  return response
}

/** The one entry the request wrote on that holding, checked for who did it and from where. */
let seen = new Map([[1, 0], [2, 0]])
async function audited(user: 1 | 2, farmId: number, action: string, path: string, body?: Record<string, unknown>) {
  const response = await send(user, path, body)
  assert(response.ok, `${action}: ${response.status} ${await response.clone().text()}`)
  const added = new Map([1, 2].map(id => [id, listHoldingAudit(id, 200).length]))
  assert.equal(added.get(farmId)! - seen.get(farmId)!, 1, `${action}: one entry on holding ${farmId}`)
  assert.equal(added.get(3 - farmId), seen.get(3 - farmId), `${action}: none on the other holding`)
  seen = added
  const entry = listHoldingAudit(farmId, 200).reduce((a, b) => a.seq > b.seq ? a : b)
  assert.equal(entry.action, action)
  assert.equal(entry.actor, user === 1 ? 'owner@farm.test' : 'helper@farm.test', `${action}: actor`)
  assert.equal(entry.ipMasked, '203.0.113.0/24', `${action}: the address, masked`)
  return entry
}

assert.deepEqual((await audited(1, 1, 'security.mode_changed', '/api/security/mode', { farm_id: 1, mode: 'away_holiday' })).metadata, { from: 'night_armed', to: 'away_holiday' })
assert.deepEqual((await audited(2, 2, 'security.mode_changed', '/api/security/mode', { mode: 'working_day', rural_watch_opt_in: true })).metadata, { from: 'night_armed', to: 'working_day', ruralWatch: true })

const permit = await audited(1, 1, 'security.permit_updated', '/api/security/permits', { farm_id: 1, sora_permit_ref: 'LBA-1', auto_escalate_seconds: 90, control_room_webhook_url: '', control_room_remove: true })
assert.equal(permit.metadata.soraPermitRef, 'LBA-1')
assert.equal(permit.metadata.controlRoomWebhook, 'cleared')
assert(!('controlRoomWebhookUrl' in permit.metadata))

const pass = await (async () => {
  const entry = await audited(2, 2, 'security.pass_created', '/api/security/passes', { label: 'Feed lorry', identifier: 'RO-AB 123' })
  assert.equal(entry.metadata.label, 'Feed lorry')
  assert(!JSON.stringify(entry).includes('RO-AB 123'), 'the plate stays out of the trail')
  return entry.target.replace('pass:', '')
})()
// The owner names no holding: the entry still lands on the one the pass is for.
assert.equal((await audited(1, 2, 'security.pass_revoked', `/api/security/passes/${pass}/revoke`, {})).metadata.label, 'Feed lorry')

await audited(2, 2, 'security.incident_response', '/api/security/incidents/1/respond', { action: 'acknowledge' })
await audited(1, 2, 'security.incident_legal_hold_locked', '/api/security/incidents/1/legal-hold', { legal_hold: true, case_ref: 'POL-1' })
noteCredentialCheck(cookies[0]!.split('=')[1]!, 1)
await audited(1, 2, 'security.evidence_exported', '/api/security/incidents/1/evidence')
await audited(1, 2, 'security.dossier_exported', '/api/security/predator-dossier/2?species=sheep&head_before=40&head_affected=2')
assert.equal((await send(1, '/api/security/predator-dossier/1?species=sheep&head_before=40&head_affected=2')).status, 422, 'an intruder is no wolf')
assert.equal((await send(1, '/api/security/predator-dossier/2')).status, 422, 'the flock\'s size is not guessed')
await audited(1, 1, 'fleet.emergency_halt', '/api/emergency/halt', { farm_id: 1 })
await audited(1, 1, 'team.access_granted', '/api/team/grants', { farm_id: 1, email: 'x@farm.test', role: 'contractor' })
await audited(1, 1, 'api_key.created', '/api/account/api-keys', { farm_id: 1, label: 'Dock', scopes: ['edge:ingest'] })

// What was refused is not recorded as done.
assert.equal((await send(1, '/api/security/mode', { farm_id: 1, mode: 'party' })).status, 422)
assert.equal((await send(1, '/api/security/passes/999/revoke', {})).status, 404)
assert.deepEqual([1, 2].map(id => listHoldingAudit(id, 200).length), [seen.get(1), seen.get(2)])

console.log(JSON.stringify({ oracle: 'security-audit-trail', entries: seen.get(1)! + seen.get(2)! }))
