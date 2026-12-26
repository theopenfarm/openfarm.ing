import { Database } from 'bun:sqlite'
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { rateLimit, resetRateLimiters, runWithRequest, useRateLimitStorage } from '@stacksjs/router'
import { keepRateLimitsAcrossRestarts, sqliteRateLimitStorage } from '../../app/Support/rate-limit-store'
import { configureOperationalStorePath } from '../../app/Support/sqlite-kv'

const HOUR = 3_600_000
const root = join(import.meta.dir, '../..')

describe('request limits', () => {
  let directory = ''
  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), 'open-farming-limits-'))
    configureOperationalStorePath(join(directory, 'stacks.sqlite'))
  })
  afterEach(() => {
    configureOperationalStorePath(null)
    useRateLimitStorage(null)
    resetRateLimiters()
    rmSync(directory, { recursive: true, force: true })
  })

  const store = (clock?: () => number) => sqliteRateLimitStorage(join(directory, 'rate-limits.sqlite'), clock)
  /** What starting the server again does to the limiters. */
  function restart(): void {
    resetRateLimiters()
    keepRateLimitsAcrossRestarts()
  }
  async function ask(ip = '198.51.100.7'): Promise<number> {
    const request = new Request('http://localhost/api/account/gdpr-export', { headers: { 'X-Forwarded-For': ip } })
    try {
      await runWithRequest(request as never, () => rateLimit('gdpr-export', 3).per('hour'))
      return 200
    }
    catch (error) {
      return (error as { status?: number }).status ?? 500
    }
  }

  it('hold across a restart, for the caller who used them up', async () => {
    restart()
    expect([await ask(), await ask(), await ask(), await ask()]).toEqual([200, 200, 200, 429])
    restart()
    expect(await ask()).toBe(429)
    expect(await ask('203.0.113.20')).toBe(200)
    expect(readFileSync(join(directory, 'rate-limits.sqlite')).includes('198.51.100.7')).toBe(false)
  })

  it('are counted by both servers together, once per window', async () => {
    let now = 1_000
    const [site, api] = [store(() => now), store(() => now)]
    expect(await site.increment('key', HOUR)).toEqual({ count: 1, resetTime: now + HOUR })
    now += 5
    expect(await api.increment('key', HOUR)).toEqual({ count: 2, resetTime: 1_000 + HOUR })
    expect(await api.increment('key', 60_000), 'another window is another budget').toMatchObject({ count: 1 })
    expect(await site.getCount!('key')).toBe(2)
    now = 1_000 + HOUR
    expect(await site.getCount!('key')).toBe(0)
    expect(await site.increment('key', HOUR)).toEqual({ count: 1, resetTime: now + HOUR })
    await api.reset('key')
    expect(await site.increment('key', HOUR)).toMatchObject({ count: 1 })
    site.close()
    api.close()
  })

  it('leave no expired rows behind', async () => {
    let now = 1_000
    const limits = store(() => now)
    for (let i = 0; i < 50; i++)
      await limits.increment(`visitor-${i}`, 60_000)
    now += HOUR
    await limits.increment('visitor-new', 60_000)
    limits.close()
    const db = new Database(join(directory, 'rate-limits.sqlite'), { readonly: true })
    expect(db.query('SELECT COUNT(*) AS rows FROM rate_limits').get()).toEqual({ rows: 1 })
    db.close()
  })

  it('are counted in memory while the store fails, and on disk again after', async () => {
    let now = 1_000
    const path = join(directory, 'rate-limits.sqlite')
    mkdirSync(path)
    const limits = store(() => now)
    expect(await limits.increment('key', HOUR)).toMatchObject({ count: 1 })
    expect(await limits.increment('key', HOUR)).toMatchObject({ count: 2 })
    expect(await limits.getCount!('key'), 'also what the caller is told').toBe(2)
    rmSync(path, { recursive: true })
    now += 60_000
    await limits.increment('key', HOUR)
    expect(await store(() => now).getCount!('key')).toBe(1)

    // Another process holding the write lock delays one request, briefly.
    const other = new Database(path)
    other.run('BEGIN IMMEDIATE')
    const started = performance.now()
    expect((await limits.increment('key', HOUR)).count).toBeGreaterThan(0)
    expect((await limits.increment('key', HOUR)).count).toBeGreaterThan(0)
    expect(performance.now() - started).toBeLessThan(2_000)
    other.run('ROLLBACK')
    other.close()
    limits.close()
  })

  it('are kept by both production servers', () => {
    for (const entry of ['app/ProductionServer.ts', 'app/ProductionApiServer.ts'])
      expect(readFileSync(join(root, entry), 'utf8')).toMatch(/await bootOpenFarmRuntime\([^\n]*\nkeepRateLimitsAcrossRestarts\(\)\n/)
  })
})
