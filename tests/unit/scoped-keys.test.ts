import { createHash } from 'node:crypto'
import { describe, expect, it } from 'bun:test'
import { activeApiKeyCount, createFarmApiKey, revokeFarmApiKey, rotateFarmApiKey, verifyFarmApiKey } from '../../app/Support/integrations/scoped-keys'
import { opsKvGet, opsKvSet } from '../../app/Support/sqlite-kv'

describe('scoped API key ids', () => {
  it('draws 8-byte ids, so one holding\'s key never lands on another\'s index entry', () => {
    const { plaintext, record } = createFarmApiKey({ farmId: 96_201, userId: 1, label: 'Dock', scopes: ['edge:ingest'] })
    expect(record.prefix).toMatch(/^of_live_[0-9a-f]{16}$/)
    expect(plaintext.startsWith(`${record.prefix}_`)).toBe(true)
    expect(opsKvGet<number>('api_keys:prefix_idx', record.prefix)).toBe(96_201)
    expect(verifyFarmApiKey(plaintext, 'edge:ingest')).toMatchObject({ valid: true, farmId: 96_201 })

    const rotated = rotateFarmApiKey(96_201, record.id)
    expect(rotated.ok && rotated.prefix).toMatch(/^of_live_[0-9a-f]{16}$/)
    // The old key stays valid through its grace period.
    expect(verifyFarmApiKey(plaintext, 'edge:ingest').valid).toBe(true)
  })

  it('still accepts a key issued with a 4-byte id', () => {
    const plaintext = 'of_live_0badc0de_legacy-secret-value-0123456789'
    const now = new Date()
    opsKvSet('api_keys:farm', '96202', [{
      id: 'key_0badc0de',
      farmId: 96_202,
      userId: 1,
      prefix: 'of_live_0badc0de',
      tokenHash: createHash('sha256').update(plaintext).digest('hex'),
      label: 'Old dock',
      scopes: ['edge:ingest'],
      createdAt: now.toISOString(),
      expiresAt: new Date(now.getTime() + 86_400_000).toISOString(),
      lastUsedAt: null,
      revokedAt: null,
    }], null)
    opsKvSet('api_keys:prefix_idx', 'of_live_0badc0de', 96_202, null)
    expect(verifyFarmApiKey(plaintext, 'edge:ingest')).toMatchObject({ valid: true, farmId: 96_202 })
  })
})

describe('expired API keys', () => {
  const start = new Date('2026-07-01T00:00:00Z')
  const later = new Date('2026-07-03T00:00:00Z')

  it('are not rotated into a key that never works', () => {
    const { record } = createFarmApiKey({ farmId: 96_203, userId: 1, label: 'Dock', scopes: ['edge:ingest'], expiresInDays: 1, now: start })
    expect(rotateFarmApiKey(96_203, record.id, 60, later)).toMatchObject({ ok: false, reason: 'expired' })
    const rotated = rotateFarmApiKey(96_203, record.id, 60, start)
    expect(rotated.ok && verifyFarmApiKey(rotated.plaintext, 'edge:ingest', start).valid).toBe(true)
  })

  it('leave room for new keys and are not counted as active', () => {
    const before = activeApiKeyCount(later.getTime())
    for (let i = 0; i < 25; i++)
      createFarmApiKey({ farmId: 96_204, userId: 1, label: `Dock ${i}`, scopes: ['edge:ingest'], expiresInDays: 1, now: start })
    expect(() => createFarmApiKey({ farmId: 96_204, userId: 1, label: 'One more', scopes: ['edge:ingest'], now: start })).toThrow(RangeError)
    expect(activeApiKeyCount(later.getTime())).toBe(before)
    const { record } = createFarmApiKey({ farmId: 96_204, userId: 1, label: 'Fresh', scopes: ['edge:ingest'], now: later })
    expect(activeApiKeyCount(later.getTime())).toBe(before + 1)
    revokeFarmApiKey(96_204, record.id)
    expect(activeApiKeyCount(later.getTime())).toBe(before)
  })
})
