/**
 * bun .github/scripts/check-migrations.ts
 *
 * A failed deploy rolls the code back but not the database, so the previous
 * release must be able to run against every new migration. This fails when two
 * migrations share a number, and when one drops, rebuilds, renames or tightens
 * an existing table without a line in the file saying why that is safe:
 *
 *   -- safe for the previous release: it never reads or writes this column
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import process from 'node:process'

/** Migrations up to here ran in production before this check existed. */
const LAST_EXEMPT = 224
/** Two old files share 159, and both are in production's ledger. */
const LAST_SHARED_NUMBER = 159
const REASON = /^[ \t]*--[ \t]*safe for the previous release:[ \t]*(\S.{14,})$/im
const NAME = '["`\\[]?(\\w+)["`\\]]?'

/** What in a migration the previous release may not survive. */
export function riskyChanges(sql: string): string[] {
  const code = sql.replace(/'(?:[^']|'')*'|--[^\n]*|\/\*[\s\S]*?\*\//g, match => match.startsWith('\'') ? '\'\'' : ' ')
  const all = (pattern: string) => [...code.matchAll(new RegExp(pattern, 'gi'))]
  const created = new Set(all(`\\bcreate\\s+table\\s+(?:if\\s+not\\s+exists\\s+)?${NAME}`).map(m => m[1]!.toLowerCase()))
  const existing = (table: string) => !created.has(table.toLowerCase())

  const found: string[] = []
  for (const [, table] of all(`\\bdrop\\s+table\\s+(?:if\\s+exists\\s+)?${NAME}`)) {
    if (existing(table!))
      found.push(code.match(new RegExp(`\\brename\\s+to\\s+["\`\\[]?${table}\\b`, 'i')) ? `rebuilds ${table}` : `drops ${table}`)
  }
  for (const [, table, change] of all(`\\balter\\s+table\\s+${NAME}\\s+([^;]+)`)) {
    if (!existing(table!))
      continue
    if (/^(?:rename|drop)\b/i.test(change!))
      found.push(`${change!.trim().split(/\s+/)[0]!.toLowerCase()}s part of ${table}`)
    else if (/\bnot\s+null\b/i.test(change!) && !/\bdefault\b/i.test(change!))
      found.push(`adds a required column to ${table}`)
  }
  for (const [, table] of all(`\\bcreate\\s+unique\\s+index\\s+(?:if\\s+not\\s+exists\\s+)?["\`\\[]?\\w+["\`\\]]?\\s+on\\s+${NAME}`)) {
    if (existing(table!))
      found.push(`adds a unique rule to ${table}`)
  }
  for (const [, table] of all(`\\bcreate\\s+trigger\\b(?:(?!\\bend\\b)[\\s\\S])*?\\bon\\s+${NAME}(?:(?!\\bend\\b)[\\s\\S])*?\\braise\\s*\\(`)) {
    if (existing(table!))
      found.push(`adds a trigger that refuses writes to ${table}`)
  }
  return found
}

export function migrationProblems(files: Record<string, string>): string[] {
  const problems: string[] = []
  const numbers = new Map<string, string>()
  for (const [file, sql] of Object.entries(files).sort(([a], [b]) => a.localeCompare(b))) {
    const number = /^(\d+)-/.exec(file)?.[1]
    if (!number) {
      problems.push(`${file} has no number.`)
      continue
    }
    if (Number(number) > LAST_SHARED_NUMBER && numbers.has(number))
      problems.push(`${file} has the same number as ${numbers.get(number)}.`)
    numbers.set(number, file)
    if (Number(number) <= LAST_EXEMPT || REASON.test(sql))
      continue
    const risky = riskyChanges(sql)
    if (risky.length > 0)
      problems.push(`${file} ${risky.join(', ')}. Say why the previous release still works with it, in a line "-- safe for the previous release: ...", or split it so it does.`)
  }
  return problems
}

if (import.meta.main) {
  const directory = 'database/migrations'
  const files = readdirSync(directory).filter(file => file.endsWith('.sql'))
  const problems = migrationProblems(Object.fromEntries(files.map(file => [file, readFileSync(join(directory, file), 'utf8')])))
  for (const problem of problems)
    console.error(`::error::${problem}`)
  if (problems.length > 0)
    process.exit(1)
  console.log(`${files.length} migrations have their own number, and every one since ${LAST_EXEMPT} suits the previous release.`)
}
