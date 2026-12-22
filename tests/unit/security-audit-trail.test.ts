import { afterEach, describe, expect, test } from 'bun:test'
import { resolveTrustedClientIp } from '../../app/Support/session'
import { runPrivateDatabaseFixture } from '../support/private-database'

test('every security action leaves an audit entry with who did it and from where', async () => {
  await runPrivateDatabaseFixture('Security audit trail', 'tests/fixtures/security-audit-trail.ts', 'security-audit-trail')
}, 240_000)

describe('resolveTrustedClientIp', () => {
  const before = process.env.TRUSTED_PROXY_IPS
  afterEach(() => {
    if (before === undefined)
      delete process.env.TRUSTED_PROXY_IPS
    else
      process.env.TRUSTED_PROXY_IPS = before
  })

  test('calls the router\'s ip() instead of writing the function into the address', () => {
    delete process.env.TRUSTED_PROXY_IPS
    expect(resolveTrustedClientIp({ ip: () => '203.0.113.9' })).toBe('203.0.113.9')
    expect(resolveTrustedClientIp({ ip: '203.0.113.9' })).toBe('203.0.113.9')
    expect(resolveTrustedClientIp({ ip: () => null })).toBeNull()
  })

  test('believes a forwarded address only from a configured proxy', () => {
    process.env.TRUSTED_PROXY_IPS = '10.0.0.5'
    const headers = new Headers({ 'X-Forwarded-For': '198.51.100.4, 10.0.0.5' })
    expect(resolveTrustedClientIp({ ip: () => '10.0.0.5', headers })).toBe('198.51.100.4')
    expect(resolveTrustedClientIp({ ip: () => '203.0.113.9', headers })).toBe('203.0.113.9')
  })
})
