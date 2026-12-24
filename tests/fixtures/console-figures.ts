import assert from 'node:assert/strict'
import process from 'node:process'
import { database } from '@stacksjs/config'
import { db } from '@stacksjs/database'
import { mail } from '@stacksjs/email'
import { injectGlobalAutoImports } from '@stacksjs/server'
import { listFieldSprayLockouts } from '../../app/Support/agronomy/phi-rei-lockout'
import { formatDateTime, translateTokens, translationsFor } from '../../app/Support/translations'
import { holding, submit, visitor } from '../support/console-visitor'
import { renderPage, visibleText } from '../support/render-page'

const privateDatabase = process.env.DB_DATABASE_PATH
assert(privateDatabase, 'Private database path is required')
assert.equal(database.connections?.sqlite.database, privateDatabase, 'Private database admission')
mail.fake()
await injectGlobalAutoImports()

const owner = await visitor('owner@example.test')
const farm = await holding(owner, 'Hillside', [{ name: 'Top Ten', hectares: 12.5 }, { name: 'Low Meadow', hectares: 7 }])
// A holding that never recorded an area still has records.
const bare = await holding(owner, 'Riverside', [{ name: 'Yard', hectares: 0 }])
await db.updateTable('farms').set({ hectares: 0 }).where('id', '=', bare.id).execute()

const post = async (path: string, values: Record<string, string | number>) => {
  const response = await submit(path, values, { token: owner.token })
  assert.equal(response.status, 303, `${path}: ${response.status}`)
  assert.match(String(response.headers.get('location')), /ok=/, path)
}
for (const place of [farm, bare]) {
  await post('/api/agronomy/lots', { farm_id: place.id, field_id: place.fields[0]!, lot_code: `LOT-${place.id}`, stage: 'harvest', crop: 'Barley', tonnes: 4 })
  await post('/api/agronomy/phi-rei', { farm_id: place.id, field_id: place.fields[0]!, product_name: `Product ${place.id}`, rei_hours: 24, grazing_ban_days: 30, phi_days: 40 })
}
// A second, shorter lock on the same field must not hide the longer one.
await post('/api/agronomy/phi-rei', { farm_id: farm.id, field_id: farm.fields[0]!, product_name: 'Short', rei_hours: 1, grazing_ban_days: 2, phi_days: 2 })

const sustainability = async (id: number) => visibleText(await renderPage('dashboard/sustainability', { token: owner.token, query: `farm=${id}` }))
const own = await sustainability(farm.id)
const noArea = await sustainability(bare.id)
for (const [page, id] of [[own, farm.id], [noArea, bare.id]] as const)
  assert(page.includes(`LOT-${id}`) && page.includes(`Product ${id}`), `holding ${id}: its lot and its lockout are on the page`)
assert(!noArea.includes('{t:sustainabilityConsole.exampleTitle}'), 'no area, no example')
// The records come first and are not under the example's label; the example lists what it assumed.
assert(own.indexOf(`LOT-${farm.id}`) < own.indexOf('{t:sustainabilityConsole.exampleTitle}'))
for (const assumed of ['19.5 ha', '4%', '20%', '8.2 t/ha', 'EUR 215/t', 'EUR 95', 'EUR 240', 'EUR 165', 'EUR 140', 'EUR 28', '25%', '2.5%', 'EUR 12,000'])
  assert(own.includes(assumed), `the example names its assumption ${assumed}`)
for (const claim of ['QU.A.L.ITY', 'CRCF', 'durable', 'kg CO2e/t', 'cistern'])
  assert(!translateTokens(own, 'en').includes(claim), `nothing on the page claims "${claim}"`)

// The fields page has no wheel load, soil moisture or flower strip on record, so it states none.
const fields = visibleText(await renderPage('dashboard/fields', { token: owner.token, query: `farm=${farm.id}` }))
for (const invented of ['4.5%', 'tire pressure', 'uncompacted', 'L diesel'])
  assert(!translateTokens(fields, 'en').includes(invented), `the fields page does not state "${invented}"`)
assert(fields.includes('{t:fieldsConsole.hedgeRule}'))

// A lock that runs for a month is given its day, and the longest lock decides.
await db.insertInto('herds').values({ farm_id: farm.id, name: 'Cows', slug: 'cows', species: 'cattle', head_count: 20 } as any).execute()
const until = listFieldSprayLockouts(farm.id).map(lock => lock.grazingExpiresAt).sort().at(-1)!
for (const locale of ['en', 'de', 'nl'] as const) {
  const herding = visibleText(await renderPage('dashboard/herding', { token: owner.token, query: `farm=${farm.id}`, locale }))
  const text = translationsFor(locale).herdingConsole.sprayLockedUntil.replace('{time}', formatDateTime(until, locale))
  assert(herding.includes(text), `${locale}: "${text}"`)
}

console.log(JSON.stringify({ oracle: 'console-figures' }))
