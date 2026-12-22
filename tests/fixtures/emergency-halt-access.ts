import assert from 'node:assert/strict'
import { Database } from 'bun:sqlite'
import { Auth, authCookieName } from '@stacksjs/auth'
import { database } from '@stacksjs/config'
import { mail } from '@stacksjs/email'
import { serverResponse } from '@stacksjs/router'
import { injectGlobalAutoImports } from '@stacksjs/server'
import { grantFarmTeamAccess } from '../../app/Support/team/access'

const privateDatabase = process.env.DB_DATABASE_PATH
assert(privateDatabase, 'Private database path is required')
assert.equal(database.connections?.sqlite.database, privateDatabase, 'Private database admission')
mail.fake()
await injectGlobalAutoImports()

// One owner with two holdings, each with a planned move; a night watch, an
// agronomist and a night watch who never verified their address, all invited
// to the first holding only.
const seed = new Database(privateDatabase, { readwrite: true })
seed.exec(`
  INSERT INTO users(id, name, email, password, email_verified_at) VALUES
    (1, 'Owner', 'owner@farm.test', 'x', '2026-01-01 00:00:00'),
    (2, 'Night watch', 'watch@farm.test', 'x', '2026-01-01 00:00:00'),
    (3, 'Agronomist', 'agronomist@farm.test', 'x', '2026-01-01 00:00:00'),
    (4, 'Unverified watch', 'unverified@farm.test', 'x', NULL);
  INSERT INTO farms(id, user_id, name, slug) VALUES (1, 1, 'Home farm', 'home'), (2, 1, 'Hill farm', 'hill');
  INSERT INTO fields(id, farm_id, name, slug, crop, hectares) VALUES (1, 1, 'Paddock', 'paddock', 'grass', 8), (2, 2, 'Top', 'top', 'grass', 8);
  INSERT INTO herds(id, farm_id, field_id, name, slug, species, status) VALUES (1, 1, 1, 'Mob', 'mob', 'cattle', 'grazing'), (2, 2, 2, 'Hill mob', 'hill-mob', 'cattle', 'grazing');
  INSERT INTO herd_moves(id, farm_id, herd_id, from_field_id, to_field_id, reason, status) VALUES (1, 1, 1, 1, 1, 'manual', 'planned'), (2, 2, 2, 2, 2, 'manual', 'planned');
`)
for (const [email, role] of [['watch@farm.test', 'night_watch'], ['agronomist@farm.test', 'agronomist'], ['unverified@farm.test', 'night_watch']] as const)
  assert(grantFarmTeamAccess({ farmId: 1, email, displayName: email, role, invitedByUserId: 1 }).ok)

const statuses = () => (seed.query('SELECT status FROM herd_moves ORDER BY id').all() as Array<{ status: string }>).map(r => r.status)

async function halt(userId: number, body: Record<string, unknown>, origin = 'http://localhost') {
  const session = await Auth.loginUsingId(userId)
  assert(session)
  const response = await serverResponse(new Request('http://localhost/api/emergency/halt', {
    method: 'POST',
    headers: { 'Accept': 'application/json', 'Content-Type': 'application/json', 'Origin': origin, 'Cookie': `${authCookieName()}=${String(session.token)}` },
    body: JSON.stringify(body),
  }))
  assert(response instanceof Response)
  return response.status
}

// Nobody without `emergency:halt` on a holding can stop it, nor can a
// cross-site page, nor a team member whose address is unverified.
assert.equal(await halt(1, { farm_id: 1 }, 'https://evil.example'), 403, 'a cross-site halt is refused')
assert.equal(await halt(3, { farm_id: 1 }), 403, 'an agronomist cannot halt')
assert.equal(await halt(3, {}), 403, 'nor halt everything they can see')
assert.equal(await halt(4, {}), 403, 'an unverified night watch cannot halt')
assert.equal(await halt(2, { farm_id: 2 }), 403, 'the night watch cannot halt a holding they were not invited to')
for (const farm_id of ['2x', '0', 1.5, [1]])
  assert.equal(await halt(1, { farm_id }), 422, `a badly named holding (${JSON.stringify(farm_id)}) stops nothing`)
assert.deepEqual(statuses(), ['planned', 'planned'], 'nothing was stopped')

// The night watch's halt stops the holding they watch, and only that one.
assert.equal(await halt(2, {}), 200)
assert.deepEqual(statuses(), ['aborted', 'planned'])

// The owner can halt one holding by name.
assert.equal(await halt(1, { farm_id: 2 }), 200)
assert.deepEqual(statuses(), ['aborted', 'aborted'])

console.log(JSON.stringify({ oracle: 'emergency-halt-access', refused: 5, nightWatch: true, owner: true }))
