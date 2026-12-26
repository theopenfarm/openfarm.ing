import type { Job } from '@stacksjs/queue'
import assert from 'node:assert/strict'
import { Database } from 'bun:sqlite'
import { database } from '@stacksjs/config'
import PlanHerdMoves from '../../app/Jobs/PlanHerdMoves'
import { authoriseMove, planMove, startMove } from '../../app/Support/herding/moves'
import { recordFieldSprayLockout } from '../../app/Support/agronomy/phi-rei-lockout'
import { setHoldingFeaturePolicy } from '../../app/Support/security/feature-killswitch'
import { daylitPlace } from '../support/daylight'

const privateDatabase = process.env.DB_DATABASE_PATH
assert(privateDatabase, 'Private database path is required')
assert.equal(database.connections?.sqlite.database, privateDatabase, 'Private database admission')

const db = new Database(privateDatabase, { readwrite: true })
// Three blocks in a row, each gate on the edge a pair shares: Top, Middle, Bottom.
db.exec(`
  INSERT INTO farms(id, name, slug) VALUES (1, 'Hill farm', 'hill-farm');
  INSERT INTO fields(id, farm_id, name, slug, crop, hectares, boundary, gates) VALUES
    (1, 1, 'Top', 'top', 'grass', 4, '[[0,0],[1,0],[1,0.33],[0,0.33]]', '[{"toFieldId":2,"x":0.5,"y":0.33}]'),
    (2, 1, 'Middle', 'middle', 'grass', 4, '[[0,0.33],[1,0.33],[1,0.66],[0,0.66]]', '[{"toFieldId":1,"x":0.5,"y":0.33},{"toFieldId":3,"x":0.5,"y":0.66}]'),
    (3, 1, 'Bottom', 'bottom', 'grass', 4, '[[0,0.66],[1,0.66],[1,1],[0,1]]', '[{"toFieldId":2,"x":0.5,"y":0.66}]');
  INSERT INTO herds(id, farm_id, field_id, name, slug, head_count) VALUES (1, 1, 1, 'Ewes', 'ewes', 40);
  INSERT INTO farm_capabilities(farm_id, feature_slug, status) VALUES (1, 'automated-herding', 'active');
`)
setHoldingFeaturePolicy('autonomous_herding', { holdingId: 1, enabled: true })

const mild = { temperatureC: 14, humidityPercent: 60, windSpeedMs: 3, windGustMs: 5, ground: 'dry' as const }
const threat = (id: number, fieldId: number | null, kind = 'fire_hotspot') =>
  db.query(`INSERT INTO security_incidents(id, farm_id, field_id, threat_kind, severity, status) VALUES (?, 1, ?, ?, 'high', 'open')`).run(id, fieldId, kind)
const clearThreats = () => db.exec('DELETE FROM security_incidents')
const clearMoves = () => db.exec(`DELETE FROM herd_moves; UPDATE herds SET status = 'grazing', field_id = 1`)
const plan = (reason: string, toFieldId = 2) => planMove({ farmId: 1, herdId: 1, toFieldId, reason, weather: mild })

// The whole path: a fire on the mob's own block, the planner proposes the way
// out, a person authorises it and the drive starts.
threat(1, 1)
await (PlanHerdMoves.handle as (this: Job) => Promise<unknown>).call(PlanHerdMoves)
const proposed = db.query('SELECT id, reason, status, to_field_id FROM herd_moves').all() as { id: number, reason: string, status: string, to_field_id: number }[]
assert.deepEqual(proposed.map(m => [m.reason, m.status, m.to_field_id]), [['hazard', 'planned', 2]], 'the job proposes the way out of the fire')
// It is night here: a routine drive would wait for daylight, this one is warned about it and goes.
const sun = daylitPlace()
db.query('UPDATE fields SET latitude = ?, longitude = ?').run(sun.latitude, sun.longitude > 0 ? sun.longitude - 180 : sun.longitude + 180)
const authorised = await authoriseMove(1, proposed[0]!.id, 1, new Date(), mild)
assert.ok(authorised.ok, authorised.error ?? 'refused')
assert.match(authorised.warnings!.join(' '), /It is dark/)
const started = await startMove(1, proposed[0]!.id)
assert.ok(started.ok, started.error ?? 'refused')
assert.equal((db.query('SELECT status FROM herds WHERE id = 1').get() as { status: string }).status, 'moving')

// Only the two emergency reasons may leave a threatened block.
clearMoves()
for (const reason of ['rotation', 'gather', 'weather', 'manual']) {
  const refused = await plan(reason)
  assert.equal(refused.status, 409, `${reason} is refused`)
  assert.match(refused.error!, /unresolved security incident/)
}
const breach = await plan('fence_breach')
assert.ok(breach.ok, breach.error ?? 'refused')
// At night the speakers are muted, and that is said whatever the reason for the drive.
assert.deepEqual((breach.warnings ?? []).filter(warning => !warning.startsWith('Night quiet hours')), [], 'a threat somebody has placed needs no warning')

// A threat on a block the mob would enter refuses the emergency too, at each
// step: a fire that reaches the destination after planning stops the move.
const id = Number(breach.move!.id)
threat(2, 2)
assert.match((await authoriseMove(1, id, 1, new Date(), mild)).error!, /unresolved security incident/)
db.exec('DELETE FROM security_incidents WHERE id = 2')
assert.ok((await authoriseMove(1, id, 1, new Date(), mild)).ok)
threat(2, 2, 'predator')
assert.match((await startMove(1, id)).error!, /unresolved security incident/)
clearMoves()
assert.equal((await plan('hazard')).status, 409, 'the destination is threatened')
assert.equal((await plan('hazard', 3)).status, 409, 'a block on the way is threatened')

// A threat nobody has placed on a block could be anywhere. It holds back an
// ordinary move; an emergency goes ahead and says so.
clearThreats()
threat(3, null)
assert.equal((await plan('rotation')).status, 409)
const unplaced = await plan('hazard')
assert.ok(unplaced.ok, unplaced.error ?? 'refused')
assert.match(unplaced.warnings!.join(' '), /no block recorded/)
const unplacedAuthorised = await authoriseMove(1, Number(unplaced.move!.id), 1, new Date(), mild)
assert.ok(unplacedAuthorised.ok, unplacedAuthorised.error ?? 'refused')
assert.match(unplacedAuthorised.warnings!.join(' '), /no block recorded/)
assert.ok((await startMove(1, Number(unplaced.move!.id))).ok)

// A mob may leave a block that was sprayed under it, and may not enter or cross one.
clearMoves()
clearThreats()
const spray = (fieldId: number) => recordFieldSprayLockout({ farmId: 1, fieldId, productName: 'Test', reiHours: 24, phiDays: 14, grazingBanDays: 14 })
spray(1)
const offSprayed = await plan('manual')
assert.ok(offSprayed.ok, offSprayed.error ?? 'refused')
clearMoves()
spray(2)
assert.match((await plan('manual')).error!, /Block 2 is under active pesticide grazing lockout/)
assert.match((await plan('manual', 3)).error!, /Block 2 is under active pesticide grazing lockout/, 'a block on the way counts')

db.close()
console.log(JSON.stringify({ oracle: 'emergency-moves', leavesFire: true, entersNoThreat: true, unplacedWarns: true }))
