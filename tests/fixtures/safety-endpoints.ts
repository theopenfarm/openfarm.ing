import assert from 'node:assert/strict'
import { Auth, authCookieName } from '@stacksjs/auth'
import { database } from '@stacksjs/config'
import { db } from '@stacksjs/database'
import { mail } from '@stacksjs/email'
import { serverResponse } from '@stacksjs/router'
import { injectGlobalAutoImports } from '@stacksjs/server'
import { planningFieldRevision } from '../../app/Support/drone/planning-fields'
import { surveyEvidenceDigest } from '../../app/Support/drone/survey-evidence'
import { computeGeodesicHectares } from '../../app/Support/geospatial/parcel-import'
import { verifySignedComplianceBundle } from '../../app/Support/security/audit-bundle'
import { securityOverviewFor, setSecurityMode } from '../../app/Support/security/incidents'
import { storedFile } from '../../app/Support/stored-files'
import { READY_FOR_LAUNCH } from '../support/launch-readings'

const privateDatabase = process.env.DB_DATABASE_PATH
assert(privateDatabase, 'Private database path is required')
assert.equal(database.connections?.sqlite.database, privateDatabase, 'Private database admission')
mail.fake()
await injectGlobalAutoImports()

/** The endpoints a launch, a spray and an inspection rest on, asked the way an app asks them. */
async function person(name: string): Promise<{ id: number, token: string }> {
  const user = await db.insertInto('users').values({ name, email: `${name}@farm.test`, password: 'not-a-production-password-1234', email_verified_at: new Date().toISOString() } as any).returningAll().executeTakeFirst()
  return { id: Number(user!.id), token: String((await Auth.loginUsingId(Number(user!.id)))!.token) }
}
const owner = await person('owner')
const stranger = await person('stranger')
const holding = async (userId: number, slug: string) => Number((await db.insertInto('farms').values({ user_id: userId, name: slug, slug }).returningAll().executeTakeFirst())!.id)
const farmId = await holding(owner.id, 'safety-farm')
await holding(stranger.id, 'other-farm')

async function call(path: string, options: { token?: string, body?: Record<string, unknown>, origin?: string } = {}): Promise<{ status: number, body: any, headers: Headers }> {
  const response = await serverResponse(new Request(`http://localhost${path}`, {
    method: options.body ? 'POST' : 'GET',
    headers: { 'Accept': 'application/json', 'Content-Type': 'application/json', 'Origin': options.origin ?? 'http://localhost', ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}) },
    ...(options.body ? { body: JSON.stringify(options.body) } : {}),
  })) as Response
  return { status: response.status, body: await response.clone().json().catch(() => null), headers: response.headers }
}

const ring: [number, number][] = [[12, 48], [12.004, 48], [12.004, 48.005], [12, 48.005]]
const area = computeGeodesicHectares(ring)

// 1. The launch gate: everything reported and in order clears it, and one bad or missing reading does not.
assert.equal((await securityOverviewFor(farmId)).zone.zoneDigestSha256, '')
const unfenced = await call('/api/security/preflight', { token: owner.token, body: { farm_id: farmId, ...READY_FOR_LAUNCH } })
assert.equal(unfenced.status, 422, 'a holding without a perimeter launches nothing, whatever digest is sent')
assert((await setSecurityMode(farmId, 'working_day')).ok)
const digest = (await securityOverviewFor(farmId)).zone.zoneDigestSha256
const ready = { farm_id: farmId, ...READY_FOR_LAUNCH, flightControllerDigestSha256: digest, companionDigestSha256: digest }
const launch = (change: Record<string, unknown> = {}, token = owner.token) => call('/api/security/preflight', { token, body: { ...ready, ...change } })
const cleared = await launch()
assert.deepEqual([cleared.status, cleared.body.data.launchPermitted, cleared.body.data.blockingReasons], [200, true, []], JSON.stringify(cleared.body))
for (const [what, change] of Object.entries({
  'an open cabinet': { dock: { ...ready.dock, cabinetTamperSwitchOpen: true } },
  'a geofence the aircraft does not carry': { flightControllerDigestSha256: 'f'.repeat(64) },
  'a stranger on the control link': { rf: { ...ready.rf, unexpectedGcsSystemIds: [99] } },
  'a storm nearby': { airspace: { ...ready.airspace, nearestLightningKm: 3 } },
  'a jumping position': { gnss: { ...ready.gnss, positionJumpM: 12 } },
  'no dock telemetry': { dock: undefined },
  'no word on a rover': { roverPose: undefined },
  'a rover under the aircraft': { roverPose: { xM: 1, yM: 1, altitudeAglM: 0 } },
})) {
  const answer = await launch(change)
  assert.deepEqual([what, answer.status, answer.body.data.launchPermitted], [what, 422, false])
  assert(answer.body.data.blockingReasons.length > 0, `${what} is explained`)
}
assert.equal((await launch({}, stranger.token)).status, 403, 'another holding is not theirs to launch from')
assert.equal((await call('/api/security/preflight', { body: ready })).status, 401)

// 2. A treatment map is approved once, by its own holding, and what a tractor loads must be that map to the letter.
const field = await db.insertInto('fields').values({ farm_id: farmId, name: 'Long field', slug: 'long-field', crop: 'grass', hectares: area, latitude: 48.0025, longitude: 12.002, exclusions: '[]', world_geometry: JSON.stringify({ ring, holes: [], bbox: [12, 48, 12.004, 48.005] }) } as any).returningAll().executeTakeFirst()
const fieldId = Number(field!.id)
const flight = await db.insertInto('missions').values({ farm_id: farmId, field_id: fieldId, status: 'complete', purpose: 'plant-disease-detection', flown_at: new Date().toISOString(), hectares_covered: area } as any).returningAll().executeTakeFirst()
const map = await db.insertInto('treatment_maps').values({ mission_id: Number(flight!.id), field_id: fieldId, product: 'Fungicide', field_hectares: area, treated_hectares: area } as any).returningAll().executeTakeFirst()
const mapId = Number(map!.id)
const zones = [{ zoneId: 'A', ratePerHa: 1.2, unit: 'l_ha', waterwayDistanceM: 20, polygon: ring, areaHa: area }]
const approval = { farmId, fieldId, mapId, intent: 'approve', productKind: 'plant_protection', seasonNitrogenAppliedKgHa: 30, seasonHistoryRef: 'R', setbackSurveyRef: 'S', zones }
const evidence = (body: Record<string, unknown>, token = owner.token, origin?: string) => call('/api/compliance/prescription-evidence', { token, body, origin })
const loaded = { farm_id: farmId, field_id: fieldId, map_id: mapId, product_kind: 'plant_protection', product_name: 'Fungicide', season_nitrogen_applied_kg_ha: 30, zones }
const verify = (change: Record<string, unknown> = {}, token = owner.token) => call('/api/security/prescriptions/verify', { token, body: { ...loaded, ...change } })

assert.equal((await verify()).status, 422, 'an unapproved map verifies nothing')
assert.equal((await evidence({ ...approval, intent: 'sign' })).status, 422)
assert.equal((await evidence(approval, stranger.token)).status, 403)
const abroad = await call('/api/compliance/prescription-evidence', { body: approval, origin: 'https://elsewhere.test' })
assert([401, 403].includes(abroad.status), `a request from another site is refused (${abroad.status})`)
const approved = await evidence(approval)
assert.equal(approved.status, 201, JSON.stringify(approved.body))
assert(approved.body.data.revision)
assert.equal((await evidence(approval)).status, 422, 'an approved map is not approved again')

const same = await verify()
assert.deepEqual([same.status, same.body.data?.safety.allowed], [200, true], JSON.stringify(same.body))
assert.equal((await verify({ zones: [{ ...zones[0], ratePerHa: 1.3 }] })).status, 422, 'a changed rate is not the approved map')
assert.equal((await verify({ product_name: 'Other' })).status, 422)
assert.equal((await verify({ delivery_mode: 'aerial_spray' })).status, 422)
assert.equal((await verify({ zones: [] })).status, 422)
const canWrites = await verify({ can_bus: { busName: 'ISOBUS-1', txHardwareDisabled: false, optoIsolated: true, allowClass3Write: false } })
assert.deepEqual([canWrites.status, canWrites.body.data.canDiode.compliant], [422, false], 'a bus that can write back is refused')
assert.equal((await verify({ can_bus: { busName: 'ISOBUS-1', txHardwareDisabled: true, optoIsolated: true, allowClass3Write: false } })).status, 200)
assert.equal((await verify({}, stranger.token)).status, 403)
assert.deepEqual([same.body.data.notAssessed.length, canWrites.body.data.notAssessed], [1, []], 'a bus nobody described is named as not checked')

// An approved nitrogen map carries the field's requirement, so it can be verified at all.
const nitrogenMap = await db.insertInto('treatment_maps').values({ mission_id: Number(flight!.id), field_id: fieldId, product: 'KAS', field_hectares: area, treated_hectares: area } as any).returningAll().executeTakeFirst()
const nitrogen = { mapId: Number(nitrogenMap!.id), productKind: 'nitrogen_fertiliser', nitrogenFraction: 0.27, nitrogenRequirementKgHa: 180, zones: [{ ...zones[0], unit: 'kg_n_ha', ratePerHa: 50 }] }
assert.equal((await evidence({ ...approval, ...nitrogen })).status, 201)
const verifiedNitrogen = await verify({ map_id: nitrogen.mapId, product_kind: nitrogen.productKind, product_name: 'KAS', zones: nitrogen.zones })
assert.deepEqual([verifiedNitrogen.status, verifiedNitrogen.body.data?.safety.violations], [200, []], JSON.stringify(verifiedNitrogen.body))

// 3. The signed bundle proves itself, and a changed byte breaks it.
const bundle = await call(`/api/compliance/signed-bundle?farm=${farmId}`, { token: owner.token })
assert.equal(bundle.status, 200, JSON.stringify(bundle.body))
assert.equal(bundle.headers.get('X-Bundle-Root-Sha256'), bundle.body.data.rootSha256)
assert.deepEqual(bundle.body.data.manifest.map((entry: { filename: string }) => entry.filename), ['activity.json', 'sustainability-gap.csv', 'pflschg-spritzbuch.csv', 'nutrient-applications.json', 'insurer-certificate.json'])
assert.deepEqual(verifySignedComplianceBundle(bundle.body.data), { valid: true })
const tampered = structuredClone(bundle.body.data)
tampered.artifacts[2].content = tampered.artifacts[2].content.replace(/.$/s, 'X')
assert.equal(verifySignedComplianceBundle(tampered).valid, false)
assert.equal((await call(`/api/compliance/signed-bundle?farm=${farmId}`)).status, 401)
assert.equal((await call(`/api/compliance/signed-bundle?farm=${farmId}`, { token: stranger.token })).status, 403)

// 4. File digests are for the people who run the platform, not for every farmer.
const digests = await call(`/api/security/fim-status?farm=${farmId}`, { token: owner.token })
assert.deepEqual([digests.status, digests.body.code], [403, 'admin_role_required'])
assert.equal((await call('/api/security/fim-status')).status, 401)

// 5. A survey file is handed out byte for byte, and one that changed in storage is refused.
const survey = await db.insertInto('survey_evidence').values({ principal_id: owner.id, farm_id: farmId, field_id: fieldId, field_revision: surveyEvidenceDigest(String(await planningFieldRevision(owner.id, farmId, fieldId))), attempt_sha256: 'a', source_sha256: 's', verifier_sha256: 'v', status: 'completed', verification_json: '{}', files_committed_at: new Date().toISOString() } as any).returningAll().executeTakeFirst()
const original = new Uint8Array([0, 255, 16, 128, 7])
const file = await db.insertInto('survey_evidence_files').values({ evidence_id: Number(survey!.id), relative_path: 'dataset/plane.uint16le', sha256: surveyEvidenceDigest(original), byte_length: original.length, ...storedFile(original) } as any).returningAll().executeTakeFirst()
const download = async (token: string) => await serverResponse(new Request(`http://localhost/api/agriculture/survey-evidence/${survey!.id}/files/${file!.id}`, { headers: { Cookie: `${authCookieName()}=${token}` } })) as Response
const handedOut = await download(owner.token)
assert.equal(handedOut.status, 200, await handedOut.clone().text())
assert.deepEqual(new Uint8Array(await handedOut.arrayBuffer()), original)
assert.equal((await download(stranger.token)).status, 404)
await db.updateTable('survey_evidence_files').set({ content: new Uint8Array([0, 255, 16, 128, 8]) } as any).where('id', '=', Number(file!.id)).execute()
assert.equal((await download(owner.token)).status, 503, 'a file that changed in storage is not handed out')
console.log(JSON.stringify({ oracle: 'safety-endpoints' }))
