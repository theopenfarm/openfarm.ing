import assert from 'node:assert/strict'
import { Database } from 'bun:sqlite'
import { database } from '@stacksjs/config'
import { clearCatalogCache, fieldReport, findFeature, findUseCase } from '../../app/Support/catalog'
import { features } from '../../app/Support/content/features'
import { useCases } from '../../app/Support/content/use-cases'

const privateDatabase = process.env.DB_DATABASE_PATH
assert(privateDatabase, 'Private database path is required')
assert.equal(database.connections?.sqlite.database, privateDatabase, 'Private database admission')

const synced = Bun.spawnSync([process.execPath, '--no-install', '--no-env-file', 'node_modules/@stacksjs/buddy/dist/cli.js', 'catalog:sync'], { env: process.env, stdout: 'pipe', stderr: 'pipe' })
assert.equal(synced.exitCode, 0, (synced.stdout.toString() + synced.stderr.toString()).slice(-2000))

const feature = features[0]!
const useCase = useCases[0]!
const db = new Database(privateDatabase, { readwrite: true })
const rename = (table: string, slug: string, name: string) => db.run(`UPDATE ${table} SET name = ? WHERE slug = ?`, [name, slug])

// A detail lookup warms the same list the index pages read.
clearCatalogCache()
assert.equal((await findFeature(feature.slug))?.name, feature.name)
assert.equal((await findUseCase(useCase.slug))?.name, useCase.name)

// Further lookups, for any slug, come from that list rather than a query per
// request: a change in the table does not show until the list expires.
rename('features', feature.slug, 'Renamed in the database')
rename('use_cases', useCase.slug, 'Renamed in the database')
assert.equal((await findFeature(feature.slug))?.name, feature.name, 'a warm capability lookup must not query the table')
assert.equal((await findUseCase(useCase.slug))?.name, useCase.name, 'a warm use-case lookup must not query the table')
assert.equal((await findFeature(features[1]!.slug))?.name, features[1]!.name)
assert.equal(await findFeature('not-a-capability'), undefined)
assert.equal(await findUseCase('not-a-use-case'), undefined)

// Once the cache is dropped the lookups read the table again.
clearCatalogCache()
assert.equal((await findFeature(feature.slug))?.name, 'Renamed in the database')
assert.equal((await findUseCase(useCase.slug))?.name, 'Renamed in the database')

// A slug the table has not caught up with still resolves from the authored catalog.
db.run('DELETE FROM features WHERE slug = ?', [features[2]!.slug])
clearCatalogCache()
assert.equal((await findFeature(features[2]!.slug))?.name, features[2]!.name)
// The demonstration field's report is kept the same way: five tables are
// read once, not on every page view, and a caller cannot change the copy
// the next caller gets.
clearCatalogCache()
const report = await fieldReport()
assert(report, 'the published demonstration field has a report')
db.run('UPDATE treatment_maps SET treated_hectares = 9.99')
report.detections.length = 0
const warm = await fieldReport()
assert.equal(warm?.treatedHectares, report.treatedHectares, 'a warm report must not query the tables')
assert.notEqual(warm?.detections.length, 0, 'a caller mutating its copy does not change the cached report')
clearCatalogCache()
assert.equal((await fieldReport())?.treatedHectares, 9.99, 'once cleared, the report reads the tables again')

db.close()
console.log(JSON.stringify({ oracle: 'catalog-lookup', warmLookupsSkipTheTable: true, clearedLookupsReadTheTable: true, authoredFallback: true, fieldReportKept: true }))
