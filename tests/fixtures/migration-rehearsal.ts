/**
 * bun tests/fixtures/migration-rehearsal.ts [path/to/source.sqlite] [--all-features]
 * Only the SQLite online backup connection reads the supplied database.
 * All Buddy processes run inside a disposable application directory.
 */
import assert from 'node:assert/strict'
import { Database } from 'bun:sqlite'
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const args = process.argv.slice(2)
const all = args.includes('--all-features')
const source = args.find(a => !a.startsWith('--'))
const root = mkdtempSync('/tmp/openfarm-rehearsal.')
const target = join(root, 'database', 'trial.sqlite')
const migrations = 'database/migrations'
const files = readdirSync(migrations).filter(name => name.endsWith('.sql')).sort()
const quote = (value: string) => '"' + value.replaceAll('"', '""') + '"'

function run(...command: string[]) {
  const result = Bun.spawnSync(command, {
    cwd: root,
    env: {
      PATH: process.env.PATH, HOME: root, APP_ENV: 'local', NODE_ENV: 'development',
      DB_CONNECTION: 'sqlite', DB_DATABASE_PATH: target, OPENFARM_OPS_DB_PATH: target,
    },
  })
  const output = result.stdout.toString() + result.stderr.toString()
  assert.equal(result.exitCode, 0, output.slice(0, 2400))
  return output
}

function check(db: Database) {
  assert.deepEqual(db.query('PRAGMA integrity_check').values(), [['ok']])
  assert.deepEqual(db.query('PRAGMA foreign_key_check').values(), [])
  assert.equal(db.query("SELECT name FROM sqlite_schema WHERE name LIKE '_qb_tmp_%'").get(), null)
}

// Compare multisets of old columns, including nulls and SQLite storage types.
// Do not emit column contents into logs, even when an assertion fails.
function compare(db: Database, before: string, replay = false, fresh = false) {
  db.query('ATTACH DATABASE ? AS baseline').run(before)
  const tables = db.query("SELECT name FROM baseline.sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%'").values()
  for (const [name] of tables) {
    const table = quote(String(name))
    const columns = db.query(`PRAGMA baseline.table_info(${table})`).values().map(row => quote(String(row[1])))
    const projection = columns.flatMap(c => [`typeof(${c})`, `hex(CAST(${c} AS BLOB))`]).join(', ')
    const rows = (schema: string) => `SELECT ${projection}, count(*) FROM ${schema}.${table} GROUP BY ${projection}`
    assert.equal(db.query(`${rows('baseline')} EXCEPT ${rows('main')} LIMIT 1`).values().length, 0, `Lost or changed records in ${table}`)
    if (replay || name !== 'migrations')
      assert.equal(db.query(`${rows('main')} EXCEPT ${rows('baseline')} LIMIT 1`).values().length, 0, `Unexpected records in ${table}`)
  }
  assert.equal(db.query(`SELECT 1 FROM baseline.sqlite_sequence b LEFT JOIN main.sqlite_sequence a ON b.name=a.name
    WHERE b.seq > 0 AND (a.seq IS NULL OR a.seq < b.seq) LIMIT 1`).get(), null, 'Sequence regressed')
  if (replay) {
    // After creating the newsletter tables on first boot, Stacks shortens
    // these three double-prefixed index names on the next boot. Match the
    // exact old DDL, so changing uniqueness, table or columns still fails.
    const schema = (alias: string) => db.query(`SELECT type,name,sql FROM ${alias}.sqlite_schema`).values().map(([type, name, sql]) => {
      if (fresh && alias === 'baseline' && type === 'index') {
        for (const [table, column] of [['email_lists', 'slug'], ['email_lists', 'uuid'], ['email_list_subscribers', 'uuid']]) {
          const canonical = `${table}_${column}_unique`
          if (name === `${table}_${canonical}` && sql === `CREATE UNIQUE INDEX ${name} ON ${table} (${column})`)
            return JSON.stringify([type, canonical, `CREATE UNIQUE INDEX "${canonical}" ON ${table} (${column})`])
        }
      }
      return JSON.stringify([type, name, sql])
    }).sort()
    const actual = schema('main')
    const expected = schema('baseline')
    assert.equal(actual.length, expected.length)
    assert.deepEqual(actual.filter(row => !expected.includes(row)), [])
  }
  db.exec('DETACH DATABASE baseline')
  return tables.length
}

try {
  mkdirSync(join(root, 'storage/framework'), { recursive: true })
  for (const file of ['app', 'config', 'routes', 'package.json', 'bunfig.toml', 'tsconfig.json', 'buddy', 'site.config.ts', migrations, 'storage/framework/database/model-snapshot.sqlite.json'])
    cpSync(file, join(root, file), { recursive: true })
  for (const dir of ['node_modules', 'storage/framework/defaults'])
    symlinkSync(resolve(dir), join(root, dir))
  if (all) {
    for (const feature of ['commerce', 'cms', 'realtime', 'dashboard']) {
      const path = join(root, 'config', feature + '.ts')
      writeFileSync(path, readFileSync(path, 'utf8').replace(/^  enabled: false,/m, '  enabled: true,'))
    }
  }
  if (source) {
    run('sqlite3', '-readonly', resolve(source), `.backup '${root}/before.sqlite'`)
    cpSync(join(root, 'before.sqlite'), target)
  }
  const migrate = () => run('./buddy', 'migrate', '--no-generate', '--force')
  const status = () => run('./buddy', 'migrate:status', '--require-applied')
  migrate()
  status()
  const db = new Database(target, { readwrite: true })
  check(db)
  const names = db.query('SELECT migration FROM migrations ORDER BY migration').values().flat()
  if (all)
    assert.deepEqual(names, files)
  const compared = source ? compare(db, join(root, 'before.sqlite')) : 0
  db.close()
  for (let pass = 0; pass < (source ? 1 : 2); pass++) {
    const before = join(root, `replay-${pass}.sqlite`)
    run('sqlite3', '-readonly', target, `.backup '${before}'`)
    assert.match(migrate(), /Nothing to migrate/)
    status()
    const replay = new Database(target, { readwrite: true })
    check(replay)
    compare(replay, before, true, !source && pass === 0)
    replay.close()
  }
  console.log(`Verified ${names.length} migrations, ${compared} original tables, integrity, foreign keys and unchanged replay.`)
}
finally {
  rmSync(root, { recursive: true, force: true })
}
