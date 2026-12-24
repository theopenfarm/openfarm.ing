import { describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { HOLDING_KV_POLICY } from '../../app/Support/account-erasure/holding-kv'
import { applicationRetainUntil, summarizeKept } from '../../app/Support/account-erasure/plan'
import { EXPORT_EXCLUDED_NAMESPACES, exportedNamespaces } from '../../app/Support/account-export'
import { isSensitiveFieldName } from '../../app/Support/account-gdpr'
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
      if (!/opsKv/.test(source))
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
    for (const notANamespace of ['enc:v1:', 'of_2fa_challenge', 'abcdefghijklmnopqrstuvwxyz', 'staff', 'creator_left', 'secret-reveal:aes-256-gcm-v1'])
      namespaces.delete(notANamespace)

    const unclassified = [...namespaces].filter(ns => !Object.hasOwn(HOLDING_KV_POLICY, ns)).sort()
    expect(unclassified).toEqual([])
  })

  test('plant protection records are kept three years after their year, fertiliser records seven', () => {
    expect(applicationRetainUntil({ lockout_id: 'lock-1', applied_at: '2026-06-01T08:00:00.000Z' })).toBe('2029-12-31')
    // New Year's Eve in UTC is already the next year on the farm's clock.
    expect(applicationRetainUntil({ lockout_id: 'lock-1', applied_at: '2026-12-31T23:30:00.000Z' })).toBe('2030-12-31')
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

  test('the export leaves out only stores the erasure policy knows, and reads every other store of a holding', () => {
    for (const namespace of Object.keys(EXPORT_EXCLUDED_NAMESPACES))
      expect(Object.hasOwn(HOLDING_KV_POLICY, namespace)).toBe(true)
    const holdingStores = Object.entries(HOLDING_KV_POLICY).filter(([, policy]) => policy.kind === 'key' || policy.kind === 'retain').map(([ns]) => ns)
    expect([...exportedNamespaces(), ...Object.keys(EXPORT_EXCLUDED_NAMESPACES)].sort()).toEqual(holdingStores.sort())
  })

  test('credential fields are known by the words of their names, in either case style', () => {
    for (const name of ['password', 'remember_token', 'totp_secret', 'privateKeyPem', 'duress_pin_hash', 'api_key', 'apiKey', 'recovery_codes', 'tokenHash'])
      expect(isSensitiveFieldName(name)).toBe(true)
    for (const name of ['footprint', 'pinned', 'apiKeyId', 'evidence_sha256', 'farmName', 'keyId', 'shipping'])
      expect(isSensitiveFieldName(name)).toBe(false)
  })
})
