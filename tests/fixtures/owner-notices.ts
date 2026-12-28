import assert from 'node:assert/strict'
import { tmpdir } from 'node:os'
import { Database } from 'bun:sqlite'
import { database } from '@stacksjs/config'
import { mail } from '@stacksjs/email'
import CheckSecurityExpiries from '../../app/Jobs/CheckSecurityExpiries'
import { composeSecurityAlertEmail } from '../../app/Mail/SecurityAlertEmail'
import { eraseHoldingKv } from '../../app/Support/account-erasure/holding-kv'
import { warnOfFrostTonight } from '../../app/Support/agronomy/frost-warning'
import { deliverDueAlerts } from '../../app/Support/notifications/alerts'
import { waitingDeliveries } from '../../app/Support/notifications/outbox'
import { apiKeyNotices, expiryNotices, tellOwnerOnce } from '../../app/Support/notifications/upkeep'
import { opsKvRows } from '../../app/Support/sqlite-kv'

const privateDatabase = process.env.DB_DATABASE_PATH
assert(privateDatabase, 'Private database path is required')
assert.equal(database.connections?.sqlite.database, privateDatabase, 'Private database admission')
mail.fake()

const seed = new Database(privateDatabase, { readwrite: true })
seed.exec(`
  INSERT INTO users(id, name, email, password) VALUES (1, 'Owner', 'owner@farm.test', 'x');
  INSERT INTO farms(id, user_id, name, slug) VALUES (1, 1, 'Orchard', 'orchard'), (2, 1, 'Paused', 'paused'), (3, NULL, 'Nobody', 'nobody');
  INSERT INTO fields(id, farm_id, name, slug, crop, hectares, latitude, longitude, status) VALUES
    (1, 1, 'Hollow', 'hollow', 'apple', 3, 48.10, 11.10, 'active'),
    (2, 1, 'Slope', 'slope', 'apple', 3, 48.30, 11.10, 'active'),
    (3, 1, 'Left out', 'left-out', 'apple', 3, 48.10, 11.10, 'active'),
    (4, 1, 'Unmapped', 'unmapped', 'apple', 3, NULL, NULL, 'active'),
    (5, 2, 'Elsewhere', 'elsewhere', 'apple', 3, 48.10, 11.10, 'active');
  INSERT INTO farm_capabilities(farm_id, field_id, feature_slug, status) VALUES
    (1, NULL, 'frost-protection', 'requested'), (1, 3, 'frost-protection', 'paused'), (2, NULL, 'frost-protection', 'paused');
  INSERT INTO security_sensors(farm_id, name, kind, zone_label, status, transport, battery_percent, last_heartbeat_at) VALUES
    (1, 'Gate', 'gate_contact', 'Yard', 'online', 'poe', 8, '${new Date().toISOString()}'),
    (3, 'Alone', 'gate_contact', 'Yard', 'online', 'poe', 8, '${new Date().toISOString()}');
`)

const items = (farmId = 1) => waitingDeliveries(farmId).flatMap(delivery => (delivery.payload as { items?: unknown[] }).items ?? [])
const told = () => opsKvRows('alerts:told').length

// 1. A permit is told at 30 days, 7 days and on expiry, and not in between.
const start = Date.parse('2026-01-01T08:00:00Z')
const sora = '2026-01-31T08:00:00.000Z'
const permitDay = (daysLeft: number) => tellOwnerOnce(1, 'expiries', expiryNotices([{ kind: 'sora_permit', severity: 'warning', message: '', daysLeft }], sora), new Date(start + (30 - daysLeft) * 86_400_000))
assert.deepEqual([30, 29, 8, 7, 6, 1, 0, -1].map(permitDay), [true, false, false, true, false, false, true, false])
assert.equal(tellOwnerOnce(1, 'expiries', [], new Date(start)), false, 'nothing wrong, nothing said')
assert.equal(told(), 0, 'and what was dealt with is forgotten')

// 2. Better is not news; the same problem after it was dealt with is.
const water = (stage: number) => Array.from({ length: stage }, (_, i) => `water:W1:2026:${i}`)
const tell = (stage: number, second: number) => tellOwnerOnce(2, 'compliance', stage === 0 ? [] : [{ keys: water(stage), item: { code: 'water', source: 'Well', year: 2026, percent: 80 + stage } }], new Date(start + second * 1000))
assert.deepEqual([tell(1, 1), tell(2, 2), tell(1, 3), tell(2, 4), tell(0, 5), tell(1, 6)], [true, true, false, true, false, true])

// 3. The daily job writes to an owner and leaves a holding without one alone.
const before = items().length
const job = CheckSecurityExpiries as unknown as { handle: () => Promise<{ emails: number }> }
assert.equal((await job.handle()).emails, 1)
assert.equal((await job.handle()).emails, 0, 'not again the next day')
assert.deepEqual(items().slice(before), [{ code: 'battery', sensor: 'Gate', percent: 8 }])
assert.equal(waitingDeliveries(3).length, 0)

// 4. Frost: the covered fields, coldest first, once per night.
const forecastFor = (lowest: (latitude: number) => number, day: string) => (async (input: unknown) => {
  const latitude = Number(new URL(String(input)).searchParams.get('latitude'))
  const time = Array.from({ length: 48 }, (_, i) => new Date(Date.parse(`${day}T00:00:00Z`) + i * 3_600_000).toISOString().slice(0, 16))
  const all = (value: number) => time.map(() => value)
  const temperature = time.map((_, i) => i === 28 ? lowest(latitude) : 9)
  return Response.json({
    utc_offset_seconds: 0,
    hourly: { time, temperature_2m: temperature, temperature_80m: all(9), relative_humidity_2m: all(60), dew_point_2m: all(1), precipitation: all(0), wind_speed_10m: all(2), wind_gusts_10m: all(4), visibility: all(20_000) },
    hourly_units: { temperature_2m: '°C', temperature_80m: '°C', relative_humidity_2m: '%', dew_point_2m: '°C', precipitation: 'mm', wind_speed_10m: 'm/s', wind_gusts_10m: 'm/s', visibility: 'm' },
    daily: { sunset: [`${day}T18:00`] },
  })
}) as unknown as typeof fetch
const frost = (iso: string, lowest: (latitude: number) => number) => warnOfFrostTonight({ now: new Date(iso), fetchImpl: forecastFor(lowest, iso.slice(0, 10)) })
const cold = (latitude: number) => latitude === 48.3 ? -2.5 : 1.4

assert.deepEqual(await frost('2027-04-10T08:00:00Z', cold), { looked: false, fields: 0, unavailable: 0, emails: 0 }, 'not in the morning')
assert.equal((await frost('2027-01-10T14:00:00Z', cold)).looked, false, 'not in winter')
assert.deepEqual(await frost('2027-04-11T14:00:00Z', cold), { looked: true, fields: 2, unavailable: 0, emails: 1 })
assert.equal((await frost('2027-04-11T15:00:00Z', cold)).emails, 0, 'one email a night')
assert.equal((await frost('2027-04-12T14:00:00Z', () => 6)).emails, 0, 'a mild night')
const down = await warnOfFrostTonight({ now: new Date('2027-04-13T14:00:00Z'), fetchImpl: (async () => new Response('', { status: 503 })) as unknown as typeof fetch })
assert.deepEqual(down, { looked: true, fields: 2, unavailable: 2, emails: 0 }, 'an unread forecast is no all-clear')
const facts = waitingDeliveries(1).filter(delivery => delivery.event === 'holding.frost').map(delivery => delivery.payload)
assert.equal(facts.length, 1)
assert.deepEqual((facts[0] as { fields: unknown }).fields, [
  { name: 'Slope', lowestC: -2.5, lowestAt: '2027-04-12T04:00:00.000Z' },
  { name: 'Hollow', lowestC: 1.4, lowestAt: '2027-04-12T04:00:00.000Z' },
])

// 5. The emails read as notices, in the reader's language, and go out.
const compose = (payload: unknown, locale: 'en' | 'de' | 'nl') => composeSecurityAlertEmail({ facts: payload as never, farmName: 'Orchard', recipient: 'owner', locale, consoleUrl: 'https://openfarm.ing/dashboard/weather' })
const german = await compose(facts[0], 'de')
assert(german.subject.includes('Frost heute Nacht erwartet'), german.subject)
assert(german.text.includes('Slope: -2,5 °C gegen 06:00') || german.text.includes('−2,5 °C gegen 06:00'), german.text)
const upkeep = await compose({ kind: 'upkeep', occurredAt: new Date(start).toISOString(), items: [
  { code: 'permit', daysLeft: 1 },
  { code: 'battery', sensor: 'Gate <1>', percent: 8 },
  { code: 'water', source: 'Well', year: 2026, percent: 95 },
  { code: 'device_key', device: 'edge-1', days: 200 },
  { code: 'audit_chain', entry: 7 },
  { code: 'vet_dates', count: 2 },
] }, 'en')
for (const line of ['expires in 1 day.', 'Gate <1>: 8% left', 'Well: 95% of the 2026 allowance is used', 'edge-1: the key is 200 days old', 'at entry 7.', '2 treatments have a date'])
  assert(upkeep.text.includes(line), `${line}\n${upkeep.text}`)
assert(upkeep.html!.includes('Gate &lt;1&gt;'))
assert(german.html!.includes('lang="de"') && german.html!.includes('href="https://openfarm.ing/dashboard/weather"'))
// An alert that cannot be laid out goes out as text, never not at all.
const templates = process.cwd()
process.chdir(tmpdir())
const bare = await compose(facts[0], 'de').finally(() => process.chdir(templates))
assert.equal(bare.text, german.text)
assert.equal(bare.html, undefined)
assert(!/\{\w+\}/.test(upkeep.text + german.text), 'every placeholder is filled')
const sent = await deliverDueAlerts({ farmId: 1, now: new Date('2027-04-11T16:00:00Z') })
assert.equal(sent.failed, 0)
assert.equal(waitingDeliveries(1).length, 0)

// 5b. A key is told a week and a day before it stops working; one that never runs out or was revoked is not.
const key = (id: string, days: number | null, revokedAt: string | null = null) => ({ id, label: `Key ${id}`, expiresAt: days === null ? null : new Date(start + days * 86_400_000).toISOString(), revokedAt })
const keyDay = (day: number) => tellOwnerOnce(2, 'api-keys', apiKeyNotices([key('a', 30), key('b', null), key('c', 5, new Date(start).toISOString())], new Date(start + day * 86_400_000)), new Date(start + day * 86_400_000))
assert.deepEqual([0, 22, 23, 25, 29, 30, 31].map(keyDay), [false, false, true, false, true, false, false])
const stopped = await compose({ kind: 'upkeep', occurredAt: new Date(start).toISOString(), items: [
  { code: 'webhook_paused', webhook: 'Alarm centre', creatorLeft: false },
  { code: 'webhook_paused', webhook: 'Old adviser', creatorLeft: true },
  { code: 'api_key', label: 'FMIS', daysLeft: 1 },
] }, 'de')
for (const name of ['Alarm centre', 'Old adviser', 'FMIS'])
  assert(stopped.text.includes(name), stopped.text)
assert(!/\{\w+\}/.test(stopped.text), stopped.text)

// 6. Deleting the holding deletes what it was told.
assert(told() > 0)
eraseHoldingKv([1, 2], 1, 'owner@farm.test', true)
assert.equal(told(), 0)

console.log(JSON.stringify({ oracle: 'owner-notices' }))
