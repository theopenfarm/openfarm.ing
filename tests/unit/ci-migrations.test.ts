import { describe, expect, it } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { migrationProblems, riskyChanges } from '../../.github/scripts/check-migrations'

const directory = resolve(import.meta.dir, '../../database/migrations')
const committed = Object.fromEntries(readdirSync(directory).filter(f => f.endsWith('.sql')).map(f => [f, readFileSync(join(directory, f), 'utf8')]))

describe('migration check', () => {
  it('passes the committed migrations', () => {
    expect(migrationProblems(committed)).toEqual([])
  })

  it('recognises the rebuilds, drops and new rules the project has shipped', () => {
    const risky = (number: number) => riskyChanges(Object.entries(committed).find(([file]) => file.startsWith(String(number).padStart(10, '0')))![1])
    expect(risky(199)).toContain('rebuilds missions')
    expect(risky(156).some(change => change.startsWith('adds a unique rule to'))).toBe(true)
    // New tables, plain columns, indexes and backfills run beside the old code.
    expect(risky(207)).toEqual([])
    expect(risky(216)).toEqual([])
    expect(risky(220)).toEqual([])
    expect(risky(221)).toEqual([])
  })

  it('flags each kind of change the previous release may not survive', () => {
    expect(riskyChanges('DROP TABLE IF EXISTS "old_farms";')).toEqual(['drops old_farms'])
    expect(riskyChanges('ALTER TABLE farms DROP COLUMN region;')).toEqual(['drops part of farms'])
    expect(riskyChanges('ALTER TABLE farms RENAME COLUMN region TO area;')).toEqual(['renames part of farms'])
    expect(riskyChanges('alter table farms add column plan TEXT NOT NULL;')).toEqual(['adds a required column to farms'])
    expect(riskyChanges('ALTER TABLE farms ADD COLUMN plan TEXT NOT NULL DEFAULT \'free\';')).toEqual([])
    expect(riskyChanges('CREATE UNIQUE INDEX IF NOT EXISTS "u" ON "farms" ("name");')).toEqual(['adds a unique rule to farms'])
    expect(riskyChanges('CREATE TABLE plans (id INTEGER); CREATE UNIQUE INDEX u ON plans (id);')).toEqual([])
    expect(riskyChanges('CREATE TRIGGER t BEFORE UPDATE ON farms BEGIN SELECT RAISE(ABORT, \'no\'); END;')).toEqual(['adds a trigger that refuses writes to farms'])
    expect(riskyChanges('-- DROP TABLE farms;\nUPDATE farms SET name = \'DROP TABLE farms\';')).toEqual([])
  })

  it('accepts a risky migration only with a stated reason, and never a reused number', () => {
    const drop = 'ALTER TABLE farms DROP COLUMN region;'
    expect(migrationProblems({ '0000000225-a.sql': drop })).toHaveLength(1)
    expect(migrationProblems({ '0000000225-a.sql': `-- safe for the previous release:\n${drop}` })).toHaveLength(1)
    expect(migrationProblems({ '0000000225-a.sql': `-- safe for the previous release: it stopped reading the column\n${drop}` })).toEqual([])
    expect(migrationProblems({ '0000000224-a.sql': drop })).toEqual([])
    expect(migrationProblems({ '0000000225-a.sql': '', '0000000225-b.sql': '' })).toEqual(['0000000225-b.sql has the same number as 0000000225-a.sql.'])
  })
})
