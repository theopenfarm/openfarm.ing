import assert from 'node:assert/strict'
import { Database } from 'bun:sqlite'
import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { database } from '@stacksjs/config'

/**
 * Every index on an app model's table must be declared by that model, and
 * every declared index must exist after a full migrate.
 *
 * `buddy generate:migrations` rebuilds a SQLite table to change a column, and
 * the rebuild recreates only the indexes the model declares. An index made by
 * hand in a migration is silently dropped by the next rebuild, which once
 * included the one-live-move-per-mob rule on herd_moves.
 */
const privateDatabase = process.env.DB_DATABASE_PATH
assert(privateDatabase, 'Private database path is required')
assert.equal(database.connections?.sqlite.database, privateDatabase, 'Private database admission')
const db = new Database(privateDatabase, { readonly: true })

const normalise = (sql: string) => sql.replace(/"/g, '').replace(/\s+/g, ' ').trim().toLowerCase()
const problems: string[] = []
let checked = 0
const modelsDir = join(import.meta.dir, '../../app/Models')
for (const file of readdirSync(modelsDir).filter(name => name.endsWith('.ts')).sort()) {
  const model = (await import(join(modelsDir, file))).default
  const definition = model?.getDefinition?.()
  const table: string | undefined = definition?.table
  if (!table)
    continue
  const declared = new Map<string, { columns: string[], unique: boolean, where?: string }>()
  for (const index of definition.indexes ?? []) {
    const name = String(index.name).startsWith(`${table}_`) ? String(index.name) : `${table}_${index.name}`
    declared.set(name, { columns: index.columns, unique: Boolean(index.unique), where: index.where })
  }
  for (const [column, attribute] of Object.entries(definition.attributes ?? {})) {
    // Attributes are camelCase or snake_case; the column is always snake_case.
    const stored = column.replace(/[A-Z]/g, letter => `_${letter.toLowerCase()}`)
    if ((attribute as { unique?: boolean }).unique)
      declared.set(`${table}_${stored}_unique`, { columns: [stored], unique: true })
  }
  if (definition.traits?.useUuid)
    declared.set(`${table}_uuid_unique`, { columns: ['uuid'], unique: true })

  const actual = db.query(`SELECT name, sql FROM sqlite_master WHERE type = 'index' AND tbl_name = ? AND sql IS NOT NULL`).all(table) as { name: string, sql: string }[]
  const present = new Set(actual.map(row => row.name))
  for (const name of declared.keys()) {
    if (!present.has(name))
      problems.push(`${table}: ${name} is declared in app/Models/${file} but missing after migrate`)
  }
  for (const { name, sql } of actual) {
    checked++
    const spec = declared.get(name)
    if (!spec) {
      problems.push(`${table}: ${name} is not declared in app/Models/${file}`)
      continue
    }
    const columns = db.query(`SELECT name FROM pragma_index_info(?) ORDER BY seqno`).values(name).map(row => String(row[0]))
    if (columns.join(',') !== spec.columns.join(','))
      problems.push(`${table}: ${name} covers (${columns}) but the model declares (${spec.columns})`)
    if (/^create unique/i.test(sql) !== spec.unique)
      problems.push(`${table}: ${name} uniqueness differs from the model`)
    const where = /\bwhere\b(.*)$/i.exec(sql)?.[1]
    if (normalise(where ?? '') !== normalise(spec.where ?? ''))
      problems.push(`${table}: ${name} is partial on "${where ?? ''}" but the model says "${spec.where ?? ''}"`)
  }
}
assert.deepEqual(problems, [], problems.join('\n'))
assert(checked > 40, 'the check saw the app tables')
console.log(JSON.stringify({ oracle: 'declared-indexes', checked }))
