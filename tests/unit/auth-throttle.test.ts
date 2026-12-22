import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { RateLimiter } from '@stacksjs/auth'
import { runWithRequest } from '@stacksjs/router'
import { lockedForSeconds } from '../../app/Support/auth-throttle'
import { configureOperationalStorePath } from '../../app/Support/sqlite-kv'

const EMAIL = 'farmer@example.test'

/** Do something as a visitor from this address. */
function from<T>(ip: string, work: () => Promise<T>): Promise<T> {
  return runWithRequest(Object.assign(new Request('http://localhost/api/auth/sign-in'), { ip: () => ip }) as never, work) as Promise<T>
}

async function fail(ip: string, times: number, key = EMAIL): Promise<void> {
  for (let i = 0; i < times; i++)
    await from(ip, () => RateLimiter.recordFailedAttempt(key))
}

const isLocked = (ip: string, key = EMAIL) => from(ip, () => RateLimiter.isRateLimited(key))

describe('lockouts', () => {
  let directory = ''
  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), 'open-farming-throttle-'))
    configureOperationalStorePath(join(directory, 'ops.sqlite'))
  })
  afterEach(() => {
    configureOperationalStorePath(null)
    rmSync(directory, { recursive: true, force: true })
  })

  it('locks the network that guessed, not the farmer whose address it knows', async () => {
    await fail('198.51.100.7', 4)
    expect(await isLocked('198.51.100.7')).toBe(false)
    await fail('198.51.100.7', 1)
    expect(await isLocked('198.51.100.7')).toBe(true)
    expect(await isLocked('203.0.113.20')).toBe(false)
    const wait = await from('198.51.100.7', () => lockedForSeconds(EMAIL))
    expect(wait).toBeGreaterThan(890)
    expect(wait).toBeLessThanOrEqual(900)
  })

  it('tells IPv4 visitors apart when the socket writes them as IPv6', async () => {
    await fail('::ffff:198.51.100.7', 5)
    expect(await isLocked('198.51.100.7')).toBe(true)
    expect(await isLocked('::ffff:203.0.113.20')).toBe(false)
  })

  it('counts an IPv6 customer as one network', async () => {
    for (let i = 1; i <= 5; i++)
      await fail(`2001:db8:77:${i}::${i}`, 1)
    expect(await isLocked('2001:db8:77:99::1')).toBe(true)
    expect(await isLocked('2001:db8:78::1')).toBe(false)
  })

  it('still stops a guesser who changes networks, except where the owner signs in', async () => {
    // The owner signed in at home: the framework clears the key on success.
    await from('203.0.113.20', () => RateLimiter.resetAttempts(EMAIL))
    for (let i = 0; i < 12; i++)
      await fail(`198.51.100.${i}`, 4)
    expect(await isLocked('192.0.2.1')).toBe(false)
    await fail('198.51.100.50', 2)
    expect(await isLocked('192.0.2.1')).toBe(true)
    expect(await isLocked('203.0.113.20')).toBe(false)
    // Being known is no licence to guess.
    await fail('203.0.113.20', 5)
    expect(await isLocked('203.0.113.20')).toBe(true)
  })

  it('counts second-factor and password checks per account, whatever the network', async () => {
    for (const key of ['2fa:7', 'confirm-password:7', 'password_reset:farmer@example.test']) {
      for (let i = 1; i <= 5; i++)
        await fail(`198.51.100.${i}`, 1, key)
      expect(await isLocked('192.0.2.1', key)).toBe(true)
    }
    expect(await isLocked('192.0.2.1', '2fa:8')).toBe(false)
  })

  it('outlive a restart, and end after a success or fifteen minutes', async () => {
    await fail('198.51.100.7', 5)
    configureOperationalStorePath(join(directory, 'ops.sqlite'))
    expect(await isLocked('198.51.100.7')).toBe(true)

    const now = Date.now
    try {
      Date.now = () => now() + 15 * 60_000 + 1000
      expect(await isLocked('198.51.100.7')).toBe(false)
      await fail('198.51.100.7', 1)
      expect(await isLocked('198.51.100.7')).toBe(false)
    }
    finally {
      Date.now = now
    }

    await fail('198.51.100.7', 5)
    await from('198.51.100.7', () => RateLimiter.resetAttempts(EMAIL))
    expect(await isLocked('198.51.100.7')).toBe(false)
  })
})
