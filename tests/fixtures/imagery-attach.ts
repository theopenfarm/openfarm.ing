import assert from 'node:assert/strict'
import { Database } from 'bun:sqlite'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'
import { database } from '@stacksjs/config'

const privateDatabase = process.env.DB_DATABASE_PATH
assert(privateDatabase, 'Private database path is required')
assert.equal(database.connections?.sqlite.database, privateDatabase, 'Private database admission')

/**
 * `buddy imagery:attach`, run as the person who did the stitching would. A
 * field with an older and a newer completed flight, and a scheduled one: the
 * image goes on the newest completed flight and nowhere else.
 */
const SLUG = 'imagery-fixture-field'
const seed = new Database(privateDatabase, { readwrite: true })
seed.exec(`
  INSERT INTO farms(id, name, slug) VALUES (1, 'Fixture farm', 'fixture-farm');
  INSERT INTO fields(id, farm_id, name, slug, crop, hectares, status) VALUES (1, 1, 'Fixture field', '${SLUG}', 'wheat', 10, 'active'), (2, 1, 'Unflown', 'imagery-unflown', 'wheat', 4, 'active');
  INSERT INTO missions(id, farm_id, field_id, purpose, status, flown_at) VALUES
    (1, 1, 1, 'field-mapping', 'complete', '2026-04-01 06:00:00'),
    (2, 1, 1, 'field-mapping', 'complete', '2026-04-18 06:00:00'),
    (3, 1, 1, 'pest-monitoring', 'scheduled', NULL);
`)
const missions = () => seed.query('SELECT id, orthomosaic_url AS url, orthomosaic_bounds AS bounds, orthomosaic_resolution_cm AS cm FROM missions ORDER BY id').all() as { id: number, url: string | null, bounds: string | null, cm: number | null }[]

function attach(...args: string[]): { exitCode: number, output: string } {
  const result = Bun.spawnSync([process.execPath, '--no-install', '--no-env-file', 'node_modules/@stacksjs/buddy/dist/cli.js', 'imagery:attach', ...args], { env: process.env, stdout: 'pipe', stderr: 'pipe', timeout: 120_000 })
  return { exitCode: result.exitCode ?? -1, output: `${result.stdout.toString()}${result.stderr.toString()}` }
}

// A stitch in a bucket, with its footprint and resolution.
let run = attach('https://cdn.example.test/ortho.webp', `--field=${SLUG}`, '--bounds=-0.04,-0.03,1.05,1.02', '--resolution', '4')
assert.equal(run.exitCode, 0, run.output)
assert.deepEqual(missions(), [
  { id: 1, url: null, bounds: null, cm: null },
  { id: 2, url: 'https://cdn.example.test/ortho.webp', bounds: '[-0.04,-0.03,1.05,1.02]', cm: 4 },
  { id: 3, url: null, bounds: null, cm: null },
], 'the newest completed flight carries the image, the older and the scheduled ones do not')

// Refused, each leaving the flights as they were.
const before = JSON.stringify(missions())
for (const [args, reason] of [
  [[], 'Give it an image'],
  [['http://cdn.example.test/ortho.webp', `--field=${SLUG}`], 'https://'],
  [['https://user:secret@cdn.example.test/ortho.webp', `--field=${SLUG}`], 'without embedded credentials'],
  [['/imagery/../secrets.webp', `--field=${SLUG}`], 'Invalid /imagery/ path'],
  [['./notes.txt', `--field=${SLUG}`], 'Unsupported imagery format'],
  [['./missing.webp', `--field=${SLUG}`], 'No such file'],
  [['https://cdn.example.test/ortho.webp', `--field=${SLUG}`, '--bounds=1,1,0,0'], 'top-left corner'],
  [['https://cdn.example.test/ortho.webp', `--field=${SLUG}`, '--bounds=0,0,1'], 'four numbers'],
  [['https://cdn.example.test/ortho.webp', `--field=${SLUG}`, '--resolution=-2'], 'positive number'],
  [['https://cdn.example.test/ortho.webp', '--field=../../etc'], 'Invalid field slug'],
  [['https://cdn.example.test/ortho.webp', '--field=no-such-field'], 'No field with slug'],
  [['https://cdn.example.test/ortho.webp', '--field=imagery-unflown'], 'No completed flight'],
] as const) {
  run = attach(...args)
  assert.notEqual(run.exitCode, 0, `${args.join(' ')}: refused`)
  assert(run.output.includes(reason), `${args.join(' ')}: says "${reason}", got: ${run.output.slice(-300)}`)
  assert.equal(JSON.stringify(missions()), before, `${args.join(' ')}: nothing written`)
}

// A local file is copied under public/imagery as the field's slug, and an
// older copy in another format is removed, so the site serves only one.
const scratch = mkdtempSync(join(tmpdir(), 'open-farming-imagery-'))
const published = join(process.cwd(), 'public', 'imagery')
try {
  writeFileSync(join(scratch, 'ortho.png'), 'png bytes')
  writeFileSync(join(scratch, 'ortho.webp'), 'webp bytes')
  run = attach(join(scratch, 'ortho.png'), `--field=${SLUG}`)
  assert.equal(run.exitCode, 0, run.output)
  assert(existsSync(join(published, `${SLUG}.png`)))
  run = attach(join(scratch, 'ortho.webp'), `--field=${SLUG}`)
  assert.equal(run.exitCode, 0, run.output)
  assert(existsSync(join(published, `${SLUG}.webp`)))
  assert(!existsSync(join(published, `${SLUG}.png`)), 'the older format is removed')
  assert.equal(missions()[1]!.url, `/imagery/${SLUG}.webp`)
}
finally {
  for (const ext of ['png', 'webp'])
    rmSync(join(published, `${SLUG}.${ext}`), { force: true })
  rmSync(scratch, { recursive: true, force: true })
}

seed.close()
console.log(JSON.stringify({ oracle: 'imagery-attach', refusals: 12, newestCompletedFlight: true, localCopy: true }))
