import { describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { HOLDING_KV_POLICY } from '../../app/Support/account-erasure/holding-kv'
import { applicationRetainUntil, summarizeKept } from '../../app/Support/account-erasure/plan'
import { runPrivateDatabaseFixture } from '../support/private-database'

test('a farmer deletes their account: tenancy, re-authentication, kept records and the receipt', async () => {
  await runPrivateDatabaseFixture('Account erasure', 'tests/fixtures/account-erasure.ts', 'account-erasure')
}, 240_000)

describe('account erasure', () => {
  test('every operational store the app writes says what deleting an account does to it', () => {
    const root = resolve(import.meta.dir, '../../app')
    const files: string[] = []
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const path = join(dir, name)
        if (statSync(path).isDirectory())
          walk(path)
        else if (path.endsWith('.ts') && !path.includes('account-erasure'))
          files.push(path)
      }
    }
    walk(root)

    const namespaces = new Set<string>()
    for (const file of files) {
      const source = readFileSync(file, 'utf8')
      if (!/opsKv|SqliteNonceStore/.test(source))
        continue
      // Namespace constants, and namespaces passed inline as a string.
      for (const match of source.matchAll(/^(?:export )?const [A-Z_0-9]+ = '([a-z][a-z0-9_:-]*)'/gm))
        namespaces.add(match[1]!)
      for (const match of source.matchAll(/opsKv\w*\(\s*'([a-z][a-z0-9_:-]*)'/g))
        namespaces.add(match[1]!)
      for (const match of source.matchAll(/namespace = '([a-z][a-z0-9_:-]*)'/g))
        namespaces.add(match[1]!)
    }
    // Constants that sit beside a namespace but are not one.
    for (const notANamespace of ['enc:v1:', 'of_2fa_challenge', 'abcdefghijklmnopqrstuvwxyz'])
      namespaces.delete(notANamespace)

    const unclassified = [...namespaces].filter(ns => !Object.hasOwn(HOLDING_KV_POLICY, ns)).sort()
    expect(unclassified).toEqual([])
  })

  test('plant protection records are kept three years, fertiliser records seven after their year', () => {
    expect(applicationRetainUntil({ lockout_id: 'lock-1', applied_at: '2026-06-01T08:00:00.000Z' })).toBe('2029-06-01')
    expect(applicationRetainUntil({ lockout_id: 'N:7', applied_at: '2020-03-01T08:00:00.000Z' })).toBe('2027-12-31')
    // An unreadable date is kept rather than guessed at.
    expect(applicationRetainUntil({ lockout_id: 'lock-2', applied_at: 'not a date' })).toBeNull()
  })

  test('the summary of kept records names the latest day, and an open hold as open', () => {
    const summary = summarizeKept({
      holdings: [
        { farmId: 1, kept: [{ id: 1, category: 'plant_protection_records', retainUntil: '2028-01-01' }, { id: 2, category: 'legal_hold_incidents', retainUntil: null }] },
        { farmId: 2, kept: [{ id: 3, category: 'plant_protection_records', retainUntil: '2029-06-01' }, { id: 4, category: 'legal_hold_incidents', retainUntil: '2027-01-01' }] },
      ],
    })
    expect(summary).toEqual([
      { category: 'plant_protection_records', count: 2, retainUntil: '2029-06-01' },
      { category: 'legal_hold_incidents', count: 2, retainUntil: null },
    ])
  })
})
