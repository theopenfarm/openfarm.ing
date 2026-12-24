import assert from 'node:assert/strict'
import { Database } from 'bun:sqlite'
import { realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, sep } from 'node:path'
import { canonicalJson, sha256Hex } from '../../app/Support/security/privacy'
import { database } from '@stacksjs/config'
import { recordFieldSprayLockout } from '../../app/Support/agronomy/phi-rei-lockout'
import { setHoldingFeaturePolicy } from '../../app/Support/security/feature-killswitch'
import { startMove,completeMove,abortMove,reconcileMove,planMove,authoriseMove,auditMoveRecord,movesFor } from '../../app/Support/herding/moves'
import { listen } from '@stacksjs/events'
import { daylitPlace } from '../support/daylight'
// Only ever a disposable database in a fresh directory under the system temp
// directory, and the one the app's config resolved, never a real one.
const path = process.env.DB_DATABASE_PATH ?? ''
if (!path || !realpathSync(dirname(path)).startsWith(`${realpathSync(tmpdir())}${sep}open-farming-`) || database.connections?.sqlite.database !== path)
  throw new Error(`Refusing database ${path}: not a fresh test directory under ${tmpdir()}`)
const s=new Database(path,{create:true})
for(const file of Array.from(new Bun.Glob("database/migrations/*.sql").scanSync('.')).sort()) if(/00000001(24|27|30|32|47|48|53|54|55|56|58|59-alter|61|73|74|79)|0000000254/.test(file)) s.exec(await Bun.file(file).text())
s.exec(`INSERT INTO farms(id,name,slug) VALUES (1,'farm','farm');
INSERT INTO fields(id,farm_id,name,slug,crop,hectares) VALUES (1,1,'A','A','grass',1),(2,1,'B','B','grass',1);
INSERT INTO herds(id,farm_id,field_id,name,slug,head_count) VALUES (1,1,1,'herd','herd',20);
INSERT INTO farm_capabilities(farm_id,feature_slug,status) VALUES(1,'automated-herding','active');
INSERT INTO herd_moves(id,farm_id,herd_id,from_field_id,to_field_id,status,head_before,authorised_at,expires_at) VALUES (1,1,1,1,2,'authorised',20,'${new Date().toISOString()}','${new Date(Date.now()+5400000).toISOString()}')`)
// A drive waits for daylight, so the blocks lie where it is day, or night, now.
const sun = daylitPlace()
const putBlocks = (place: { latitude: number, longitude: number }, where = 'true') => s.query(`update fields set latitude=?,longitude=? where ${where}`).run(place.latitude, place.longitude)
const night = { latitude: sun.latitude, longitude: sun.longitude > 0 ? sun.longitude - 180 : sun.longitude + 180 }
putBlocks(sun)
const surveyRevision = sha256Hex(canonicalJson(s.query('SELECT id, gates, hectares, boundary, null as world, exclusions FROM fields ORDER BY id').all()))
// A mild morning, as measured on site when the move was authorised.
const mild = { temperatureC: 14, humidityPercent: 60, windSpeedMs: 3, windGustMs: 5, ground: 'dry' as const }
s.query("update herd_moves set corridor=?,weather_snapshot=?,min_standoff_m=100,max_mob_speed_ms=0.1,max_drive_minutes=2,max_received_spl_db=30").run(JSON.stringify({surveyRevision,fieldPath:[1,2],hops:1,assumed:false,points:[[0,0],[1,1]]}),JSON.stringify(mild))

const herd = () => s.query('select status,field_id,head_count,calm_moves_completed from herds where id=1').get() as any
const move = () => s.query('select * from herd_moves where id=1').get() as any
const route = move().corridor
const refuse = async (pattern: RegExp, mission?: number) => {
  const result = await startMove(1,1,mission)
  assert.equal(result.ok,false)
  assert.match(result.error!,pattern)
  assert.equal(herd().status,'grazing')
  assert.equal(move().status,'authorised')
}
s.exec("insert into farm_capabilities(farm_id,feature_slug,status,field_id) values(1,'automated-herding','paused',2)")
await refuse(/approval/)
s.exec("delete from farm_capabilities where field_id=2")
assert.equal((await startMove(1,1,undefined,new Date(),{windSpeedMs:80})).ok,false)
// An authorisation outlives its readings. Past a quarter of an hour they are read again, and with nowhere to read them from the drive waits.
s.query('update herd_moves set authorised_at=?').run(new Date(Date.now()-16*60_000).toISOString())
s.exec('update fields set latitude=null,longitude=null')
const undark = await startMove(1,1)
assert.equal(undark.ok,false)
assert.match(undark.error!,/temperature, humidity and wind/)
putBlocks(sun)
assert.equal((await startMove(1,1,undefined,new Date(),{temperatureC:14,humidityPercent:60,windSpeedMs:3,windGustMs:30})).ok,false,'a gust stops it as steady wind does')
s.query('update herd_moves set authorised_at=?').run(new Date().toISOString())
s.exec("update farm_capabilities set status='paused'")
await refuse(/approval/)
s.exec("update farm_capabilities set status='active';update herds set birthing_active=1")
await refuse(/birth|calv|lamb/i)
s.exec("update herds set birthing_active=0")
setHoldingFeaturePolicy('autonomous_herding',{holdingId:1,enabled:false})
await refuse(/disabled/)
setHoldingFeaturePolicy('autonomous_herding',{holdingId:1,enabled:true})
s.query('update herd_moves set corridor=?').run(route.replace('[1,2]','[1,null,2]'))
await refuse(/path/)
s.query('update herd_moves set corridor=?').run(route)
s.exec("insert into missions(id,farm_id,field_id,purpose) values(1,1,1,'scouting')")
await refuse(/mission/,1)
s.exec("update missions set purpose='automated-herding'")
assert.equal((await startMove(1,1,1)).ok,true)
const valid = { headAfter:20,stragglers:0,driveMinutes:1,peakMobSpeedMs:0.1,closestApproachM:115,peakAltitudeM:35,peakReceivedSplDb:26,peakDistress:0,easeOffs:0 }
for (const bad of [{headAfter:0},{headAfter:19.5,stragglers:0.5},{peakReceivedSplDb:undefined},{closestApproachM:0}]) {
  assert.equal((await completeMove(1,1,{...valid,...bad})).ok,false)
  assert.equal(move().status,'flying')
}
// A conflict found while finishing says what changed, not only that something did.
s.exec("update herds set head_count=19")
const recounted = await completeMove(1,1,valid)
assert.equal(recounted.status,409)
assert.match(recounted.error!,/manual reconciliation/)
s.exec("update herds set head_count=20,status='grazing'")
const unheld = await abortMove(1,1,'operator stop')
assert.equal(unheld.status,409)
assert.match(unheld.error!,/Herd changed before the stop/)
s.exec("update herds set status='moving'")
assert.equal(move().status,'flying')
assert.equal((await completeMove(1,1,{...valid,headAfter:0,stragglers:20})).ok,true)
assert.equal(move().stockmanship_score,null)
assert.equal(herd().field_id,null)
assert.equal(herd().calm_moves_completed,0)
assert.equal((await reconcileMove(1,1,2,0,1)).ok,false)
s.exec('update herds set head_count=17') // corrected by hand before the recount
assert.equal((await reconcileMove(1,1,2,21,1)).ok,false,'a recount above the head that set out is refused')
// Two animals did not turn up: the herd is placed with the head that did, and the loss is recorded.
const told: number[] = []
listen('herdmove:updated' as never,((row: any) => { told.push(Number(row.head_after)) }) as never)
const recount = await reconcileMove(1,1,2,18,1) as any
await Bun.sleep(10)
assert.deepEqual(told,[18],'a recount is announced like every other change to a drive')
assert.equal(recount.ok,true)
assert.equal(recount.move.missing,2)
assert.equal(herd().field_id,2)
assert.equal(herd().status,'grazing')
assert.equal(herd().head_count,18)
assert.match(String(move().summary),/18 of 20 on block 2, 2 missing/)
assert.equal((await reconcileMove(1,1,2,18,1)).ok,false,'a reconciled drive is not reconciled again')
assert.deepEqual(s.query('SELECT herd_id,head,expected,source FROM herd_counts ORDER BY id DESC LIMIT 1').get(),{herd_id:1,head:18,expected:20,source:'drive'},'the recount is in the herd\'s history, two short')
assert.equal(s.query<{expected_head:number},[]>('SELECT expected_head FROM herds WHERE id=1').get()?.expected_head,20,'and the two stay missing')
s.exec("update herd_moves set status='authorised',mission_id=null,started_at=null;update herds set field_id=1,head_count=20")
recordFieldSprayLockout({farmId:1,fieldId:2,productName:'example',reiHours:24,grazingBanDays:10,phiDays:21})
await refuse(/lockout/)
assert.equal((await abortMove(1,1,'cancel',new Date(),{ peakMobSpeedMs: 1.2, stragglers: 3 })).ok,true)
// Only what was sent counts as measured. The rest is unknown: not 0 m, 0 left behind or a full battery.
const stopped = (await movesFor(1)).find(m => m.id === 1)!.outcome as Record<string, number | null>
assert.deepEqual([stopped.peakMobSpeedMs, stopped.stragglers, stopped.closestApproachM, stopped.batteryEndPct, stopped.easeOffs, stopped.headAfter], [1.2, 3, null, null, null, null])
const stoppedAudit = await auditMoveRecord(1, 1)
assert(stoppedAudit.ok)
assert.deepEqual(stoppedAudit.audit.outcome, { ...stopped, abortReason: 'cancel' })
s.exec("insert into fields(id,farm_id,name,slug,crop,hectares) values(3,1,'C','C','grass',1),(4,1,'D','D','grass',1);insert into herds(id,farm_id,field_id,name,slug,head_count) values(2,1,4,'other','other',20)")
s.exec("update fields set boundary=case when id=3 then '[[0.5,0],[1,0],[1,1],[0.5,1]]' else '[[0,0],[0.5,0],[0.5,1],[0,1]]' end")
// Weather known to be unsafe stops even a proposal.
const scorching = await planMove({ farmId:1,toFieldId:3,herdId:1,gate:{x:0.5,y:0.5},weather:{ ...mild, temperatureC:34, humidityPercent:70 } })
assert.equal(scorching.ok,false)
const request = { farmId:1,toFieldId:3,herdId:1,gate:{x:0.5,y:0.5},weather:mild }
const race = await Promise.all([planMove(request),planMove({...request,herdId:2})])
assert.equal(race.filter(r=>r.ok).length,1,JSON.stringify(race.map(r=>r.error)))
const id = Number(race.find(r=>r.ok)!.move!.id)
// A proposal needs no reading, but authorising one does: with no weather and no
// mapped block to read a forecast for, the drive does not fly.
s.exec('update fields set latitude=null,longitude=null')
const unmeasured = await authoriseMove(1,id,1,new Date())
assert.equal(unmeasured.ok,false)
assert.match(unmeasured.error!,/temperature, humidity and wind/)
putBlocks(night)
assert.match((await authoriseMove(1,id,1,new Date(),mild)).error!,/^Low light/,'nothing is authorised in the dark')
// A block that is not on the map is taken to lie where the holding's others do.
s.exec('update fields set latitude=null,longitude=null')
putBlocks(sun,'id=2')
const auth = await authoriseMove(1,id,1,new Date(),mild)
assert.ok(auth.ok,auth.error ?? 'authorise refused')
const oldGates = s.query<{ gates: string | null }, []>('select gates from fields where id=3').get()?.gates ?? null
s.exec(`UPDATE fields SET gates='[{"toFieldId":1,"x":0.5,"y":0.8}]' WHERE id=3`)
assert.match((await startMove(1,id)).error!, /survey changed/)
s.query('update fields set gates=? where id=3').run(oldGates)
putBlocks(night)
assert.match((await startMove(1,id)).error!,/^Low light/,'night fell before the launch')
putBlocks(sun)
const start = await startMove(1,id)
assert.ok(start.ok,start.error ?? 'start refused')
const finish = await completeMove(1,id,valid)
assert.ok(finish.ok,finish.error ?? 'complete refused')
assert.equal(s.query<{ n: number }, []>('select count(*) as n from herds where field_id=3').get()?.n,1)
s.close()
