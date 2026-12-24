import assert from 'node:assert/strict'
import { Database } from 'bun:sqlite'
import { realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, sep } from 'node:path'
import { database } from '@stacksjs/config'
import { approvePrescription, approvedPrescription, recordedNitrogenKgHa, prescriptionChoices, confirmSpray, confirmNitrogen, recordUnmappedSpray, sprayJournal, unconfirmedSprays } from '../../app/Support/agronomy/applications'
import { scheduleFlight } from '../../app/Support/flight-scheduling'
import { managedCapabilities } from '../../app/Support/capabilities'
import { holdingReport } from '../../app/Support/agronomy/holding-report'
import { updateDetections } from '../../app/Support/detection-workflow'
import { computeGeodesicHectares } from '../../app/Support/geospatial/parcel-import'
import { recordFieldSprayLockout, voidFieldSprayLockout } from '../../app/Support/agronomy/phi-rei-lockout'

// Only ever a disposable database in a fresh directory under the system temp
// directory, and the one the app's config resolved, never a real one.
const path = process.env.DB_DATABASE_PATH ?? ''
if (!path || !realpathSync(dirname(path)).startsWith(`${realpathSync(tmpdir())}${sep}open-farming-`) || database.connections?.sqlite.database !== path)
  throw new Error(`Refusing database ${path}: not a fresh test directory under ${tmpdir()}`)
const s = new Database(path, { create: true })
for (const file of Array.from(new Bun.Glob('database/migrations/*.sql').scanSync('.')).sort()) {
  if (file.includes('0000000172-')) {
    s.exec("INSERT INTO farms(id,name,slug) VALUES(9,'Existing','existing'); INSERT INTO farm_capabilities(farm_id,feature_slug) VALUES (9,'existing')")
    assert.throws(() => s.exec("INSERT INTO farm_capabilities(farm_id,feature_slug,field_id) VALUES (9,'existing',1)"))
  }
  if (/00000001(22|24|26|27|29|30|32|33|47|48|53|56|72|73|74|75|78|79|81)|0000000(216|252)/.test(file))
    s.exec(await Bun.file(file).text())
}
assert.equal(s.query<{ n: number }, []>("SELECT COUNT(*) AS n FROM farm_capabilities WHERE farm_id=9").get()?.n, 1)
assert.equal(s.query("SELECT name FROM sqlite_master WHERE name='farm_capabilities_farm_slug_unique'").get(), null)
const polygon: [number, number][] = [[12, 48], [12.004, 48], [12.004, 48.005], [12, 48.005]]
const area = computeGeodesicHectares(polygon)
s.exec(`INSERT INTO farms(id,name,slug) VALUES (1,'Farm','farm');
INSERT INTO fields(id,farm_id,name,slug,crop,hectares,world_geometry) VALUES
(1,1,'A','A','grass',${area},'${JSON.stringify({ ring: polygon, holes: [], bbox: [12,48,12.004,48.005] })}'),(2,1,'B','B','grass',1,null);
INSERT INTO farm_capabilities(farm_id,field_id,feature_slug,status) VALUES
(1,null,'scouting','active'),(1,1,'scouting','paused'),(1,2,'scouting','requested');
INSERT INTO missions(id,farm_id,field_id,status,purpose) VALUES(1,1,1,'complete','plant-disease-detection');
INSERT INTO treatment_maps(id,mission_id,field_id,product,field_hectares,treated_hectares) VALUES(1,1,1,'P',${area},${area});`)
for (const id of ['null', '1'])
  assert.throws(() => s.exec(`insert into farm_capabilities(farm_id,field_id,feature_slug) values(1,${id},'scouting')`))
assert.equal((await sprayJournal(1, 'Farm')).entryCount, 0)
await assert.rejects(approvedPrescription(1, 1, 1))
s.exec("UPDATE farm_capabilities SET feature_slug='plant-disease-detection', cadence_days=CASE WHEN field_id=1 THEN 21 ELSE 7 END")
const cards = (await managedCapabilities(1)).flatMap(g => g.capabilities).filter(c => c.slug === 'plant-disease-detection')
assert.equal(cards.length, 3)
assert.equal(cards.find(c => c.status === 'paused')?.cadenceDays, 21)
assert.equal(cards.find(c => c.status === 'active')?.dueByField.length, 0)
assert.equal(await scheduleFlight(1, 1, 'plant-disease-detection', 'paused override', 1), null)
s.exec("UPDATE fields SET status='archived' WHERE id=2")
assert.equal(await scheduleFlight(1, 2, 'field-mapping', 'archived'), null)
s.exec("UPDATE fields SET status='active' WHERE id=2")
assert.ok(await scheduleFlight(1, 2, 'field-mapping', 'manual'))
assert.equal(await scheduleFlight(1, 2, 'field-mapping', 'duplicate'), null)
assert.deepEqual(s.query("SELECT planned_hectares, hectares_covered FROM missions WHERE purpose='field-mapping'").get(), { planned_hectares: 1, hectares_covered: 0 })
const data = {
  productKind: 'plant_protection', seasonNitrogenAppliedKgHa: 30, seasonHistoryRef: 'R', setbackSurveyRef: 'S',
  zones: [{ zoneId: 'A', ratePerHa: 1.2, unit: 'l_ha', waterwayDistanceM: 20, polygon, areaHa: area }],
}
s.exec("UPDATE fields SET exclusions='[[[0.2,0.2],[0.3,0.2],[0.3,0.3]]]' WHERE id=1")
await assert.rejects(approvePrescription(1, 1, 1, 7, data), /exclusion/)
s.exec("UPDATE fields SET exclusions='[]', latitude=48.0025, longitude=12.002 WHERE id=1")
const approval = await approvePrescription(1, 1, 1, 7, data)
assert.equal((await approvedPrescription(1, 1, 1)).revision, approval.revision)
assert.deepEqual((await prescriptionChoices(1))[1], [{ id: 1, product: 'P' }])
assert.deepEqual(await prescriptionChoices(9), {})
s.exec("update fields set status='archived'")
await assert.rejects(approvedPrescription(1, 1, 1))
s.exec("update fields set status='active'")
// A second map of the same product, approved before the spray below.
s.exec(`INSERT INTO treatment_maps(id,mission_id,field_id,product,field_hectares,treated_hectares) VALUES(2,1,1,'P',${area},${area})`)
const second = await approvePrescription(1, 1, 2, 7, data)
const lock = recordFieldSprayLockout({ farmId: 1, fieldId: 1, productName: 'P', reiHours: 24, grazingBanDays: 14, phiDays: 21 })
const evidence = { revision: approval.revision, lockoutId: lock.id, treatedHectares: area, rateLPerHa: 1.2, bvlRegistrationNo: 'B', operatorCertificateId: 'CERT', operatorName: 'Ada Feld', eppoCode: 'poatr', beeClass: 'B4', windSpeedMs: 3, deltaTC: 4, waterwayBufferM: 20 }
await assert.rejects(confirmSpray(1, 1, 1, 8, { ...evidence, operatorCertificateId: '' }))
await assert.rejects(confirmSpray(1, 1, 1, 8, { ...evidence, eppoCode: 'grass!' }), /EPPO/)
await assert.rejects(confirmSpray(1, 1, 1, 8, { ...evidence, rateKgPerHa: 2 }), /litres or in kilograms/)
const entry = await confirmSpray(1, 1, 1, 8, evidence)
assert.deepEqual([entry.eppoCode, entry.typeOfUse, entry.location], ['POATR', 'surface_treatment', { kind: 'coordinates', value: '48.002500, 12.002000' }])
// The same recorded spray cannot also be the evidence for the second map: that
// is a plain refusal, not the unique index's error.
await assert.rejects(confirmSpray(1, 1, 2, 8, { ...evidence, revision: second.revision }), (error: unknown) => error instanceof RangeError && /already recorded against another map/.test(error.message))
s.exec('DELETE FROM treatment_maps WHERE id=2')
assert.deepEqual(await prescriptionChoices(1), {})
await assert.rejects(confirmSpray(1, 1, 1, 8, evidence))
s.query('UPDATE missions SET flown_at=?, hectares_covered=1').run(entry.appliedAt)
s.exec(`INSERT INTO missions(farm_id,field_id,status,purpose,planned_hectares) VALUES(1,1,'cancelled','scouting',10);
INSERT INTO treatment_maps(id,mission_id,field_id,product,field_hectares,treated_hectares) VALUES(500,1,1,'N',${area},${area})`)
const nitrogen = await approvePrescription(1, 1, 500, 7, { ...data, productKind: 'nitrogen_fertiliser', nitrogenFraction: 0.25, nitrogenRequirementKgHa: 180,
  zones: [{ ...data.zones[0], unit: 'kg_n_ha', ratePerHa: 50 }] })
const nitrogenData = { revision: nitrogen.revision, appliedAt: new Date().toISOString(), unit: 'kg_n_ha', rateKgNHa: 50, treatedHectares: 1 }
await assert.rejects(confirmNitrogen(1, 1, 500, 8, { ...nitrogenData, unit: 'l_ha' }))
await confirmNitrogen(1, 1, 500, 8, nitrogenData)
// The next map cannot be approved on less nitrogen than is on record for the year; what is on record counts per hectare of the field.
const recordedN = await recordedNitrogenKgHa(1, 1, area)
assert.equal(recordedN, Math.round(50 / area * 10) / 10)
assert.equal(await recordedNitrogenKgHa(1, 2, area), 0)
assert.equal(await recordedNitrogenKgHa(1, 1, area, new Date(Date.now() + 366 * 86_400_000)), 0, 'last year is another season')
s.exec(`INSERT INTO treatment_maps(id,mission_id,field_id,product,field_hectares,treated_hectares) VALUES(501,1,1,'N2',${area},${area})`)
const followUp = { ...data, productKind: 'nitrogen_fertiliser', nitrogenFraction: 0.25, nitrogenRequirementKgHa: 180 + recordedN, zones: [{ ...data.zones[0], unit: 'kg_n_ha', ratePerHa: 50 }] }
await assert.rejects(approvePrescription(1, 1, 501, 7, { ...followUp, seasonNitrogenAppliedKgHa: recordedN - 0.1 }), (error: unknown) => error instanceof RangeError && error.message.includes(`${recordedN} kg N/ha on record`))
await approvePrescription(1, 1, 501, 7, { ...followUp, seasonNitrogenAppliedKgHa: recordedN })
s.exec('DELETE FROM treatment_maps WHERE id=501')
await assert.rejects(confirmNitrogen(1, 1, 500, 8, nitrogenData))
for (let i = 0; i < 251; i++)
  s.exec("INSERT INTO detections (farm_id,mission_id,field_id,kind,label) VALUES(1,1,1,'weed','A')")
assert.deepEqual(await updateDetections([{ id: 2, name: '', fieldIds: null, staff: false }], [1], 'treated'), { updated: 0, matched: 0, skipped: 1 })
assert.deepEqual(await updateDetections([{ id: 1, name: '', fieldIds: null, staff: false }], [1, 999], 'treated'), { updated: 1, matched: 1, skipped: 1 })
assert.deepEqual(await updateDetections([{ id: 1, name: '', fieldIds: null, staff: false }], [1], 'treated'), { updated: 0, matched: 1, skipped: 1 })
const report = await holdingReport(1, 'Farm')
assert.equal(report.activity.detectionsTotal, 251)
assert.equal(report.activity.detectionsTreated, 1)
assert.equal(report.activity.scoutedHectares, 1)
assert.equal(report.journal?.entryCount, 1)
assert.equal(report.nutrient.mineralNitrogenKg, 50)
assert.equal(report.nutrient.harvestNitrogenOfftakeKg, null)
assert.equal((await holdingReport(1, 'Farm', new Date(), [2])).activity.detectionsTotal, 0)
// A tractor pass has no map. Until its details are given the export says so, and then it is an entry like any other.
const tractor = recordFieldSprayLockout({ farmId: 1, fieldId: 2, productName: 'Granules', reiHours: 24, grazingBanDays: 0, phiDays: 0 })
const mistake = recordFieldSprayLockout({ farmId: 1, fieldId: 2, productName: 'Mistake', reiHours: 24, grazingBanDays: 0, phiDays: 0 })
voidFieldSprayLockout(1, mistake.id, 'tester', 'typed twice')
const waiting = await sprayJournal(1, 'Farm')
assert.deepEqual([waiting.entryCount, waiting.unconfirmed.map(u => u.productName)], [1, ['Granules']], 'a voided spray is not missing')
assert.match(waiting.csv, /Granules.*details not confirmed/)
const byHand = { eppoCode: 'POATR', treatedHectares: 0.5, rateKgPerHa: 5, bvlRegistrationNo: 'B2', operatorName: 'Ada Feld', operatorCertificateId: 'CERT', beeClass: 'B4', growthStageBbch: 31 }
await assert.rejects(recordUnmappedSpray(1, tractor.id, 8, byHand), /no position/)
await assert.rejects(recordUnmappedSpray(1, tractor.id, 8, { ...byHand, iacsParcel: 'DEBYLI0123456789', treatedHectares: 3 }), /no larger than the field/)
await assert.rejects(recordUnmappedSpray(9, tractor.id, 8, { ...byHand, iacsParcel: 'DEBYLI0123456789' }), /not on record/, 'another holding cannot claim it')
const unmapped = await recordUnmappedSpray(1, tractor.id, 8, { ...byHand, iacsParcel: 'debyli0123456789' })
assert.deepEqual([unmapped.mapId, unmapped.rateKgPerHa, unmapped.rateLPerHa, unmapped.location], [undefined, 5, undefined, { kind: 'iacs_parcel', value: 'DEBYLI0123456789' }])
await assert.rejects(recordUnmappedSpray(1, tractor.id, 8, { ...byHand, iacsParcel: 'DEBYLI0123456789' }), /already in the journal/)
const complete = await sprayJournal(1, 'Farm')
assert.deepEqual([complete.entryCount, complete.unconfirmedCount, complete.incomplete], [2, 0, []])
assert.deepEqual(await unconfirmedSprays(1, '2000-01-01', new Date().toISOString()), [])
assert.equal((await holdingReport(1, 'Farm')).journal?.entryCount, 2)
s.query('DELETE FROM confirmed_applications WHERE lockout_id = ?').run(tractor.id)
s.exec("update fields set crop='barley'")
assert.equal((await sprayJournal(1, 'Farm')).entries[0]?.crop, 'grass')
for (let i = 2; i <= 201; i++) {
  s.query("INSERT INTO treatment_maps(id,mission_id,field_id,product,approval_snapshot) VALUES(?,1,1,'P',?)").run(i, JSON.stringify({ revision: String(i) }))
  s.query('INSERT INTO confirmed_applications(lockout_id,farm_id,field_id,treatment_map_id,applied_at,recorded_at,operator_id,evidence) VALUES(?,1,1,?,?,?,8,?)')
    .run(String(i), i, entry.appliedAt, entry.appliedAt, JSON.stringify({ ...entry, mapId: i, entryId: String(i), revision: String(i) }))
}
assert.equal((await sprayJournal(1, 'Farm')).entryCount, 201)
s.exec("INSERT INTO treatment_maps(id,mission_id,field_id,product,status) VALUES(900,1,1,'P','applied')")
await assert.rejects(sprayJournal(1, 'Farm'), /Reconcile/)
s.exec("DELETE FROM treatment_maps WHERE id=900")
s.exec('ALTER TABLE treatment_maps RENAME TO offline_maps')
await assert.rejects(sprayJournal(1, 'Farm'))
s.close()
