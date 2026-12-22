import type { RateLimiterStore } from '@stacksjs/auth'
import { createHash } from 'node:crypto'
import { maxFailedAttempts, RateLimiter } from '@stacksjs/auth'
import { getCurrentRequest } from '@stacksjs/router'
import { resolveTrustedClientIp } from './session'
import { opsKvDelete, opsKvGet, opsKvSet, opsKvUpdate } from './sqlite-kv'

/**
 * The lockouts behind sign-in, password and second-factor checks, kept in the
 * operational store so a restart or a deploy does not hand out fresh attempts.
 *
 * A key that names an email address can be tried by anyone who knows it, so
 * its failures count per address and network: five wrong passwords lock out
 * the network they came from, not the farmer at home. A higher count over all
 * networks still stops an attacker who changes networks, except from one where
 * this account signed in recently: a stranger cannot shut the owner out there.
 *
 * Importing this module puts the store in place, so nothing that checks a
 * lockout can run on the framework's per-process memory instead.
 */

const NS_THROTTLE = 'auth:throttle'
const NS_KNOWN_NETWORK = 'auth:known_network'
const KNOWN_NETWORK_SECONDS = 30 * 86_400
/** All networks together get this many times the attempts of one. */
const ADDRESS_CEILING_FACTOR = 10

interface Attempts { attempts: number, lockedUntil: number }

const digest = (value: string) => createHash('sha256').update(value).digest('hex')

/** Failures for these keys come from strangers too. A mailed reset link counts per address on purpose: each request sends mail. */
function namesAnAddress(key: string): boolean {
  return key.includes('@') && !key.startsWith('password_reset:')
}

/** The caller's network: an IPv4 address, or the /48 an IPv6 customer is given. */
function callerNetwork(): string {
  const ip = resolveTrustedClientIp(getCurrentRequest() as Parameters<typeof resolveTrustedClientIp>[0])
  if (!ip)
    return 'unknown'
  const plain = ip.toLowerCase().replace(/^::ffff:(?=\d+\.)/, '')
  return plain.includes(':') ? plain.split(':').slice(0, 3).join(':') : plain
}

function keysFor(key: string): { own: string, shared: string | null } {
  if (!namesAnAddress(key))
    return { own: digest(key), shared: null }
  return { own: digest(`${key}|${callerNetwork()}`), shared: digest(key) }
}

function count(key: string, limit: number, now: number, ttlMs: number): void {
  opsKvUpdate<Attempts, void>(NS_THROTTLE, key, (current) => {
    const live = current && !(current.lockedUntil > 0 && current.lockedUntil <= now) ? current : { attempts: 0, lockedUntil: 0 }
    const attempts = live.attempts + 1
    const value = attempts >= limit ? { attempts: 0, lockedUntil: now + ttlMs } : { attempts, lockedUntil: live.lockedUntil }
    return { value, ttlSeconds: ttlMs / 1000, result: undefined }
  }, now)
}

const durableStore: RateLimiterStore = {
  get(key) {
    const { own, shared } = keysFor(key)
    const mine = opsKvGet<Attempts>(NS_THROTTLE, own) ?? undefined
    const all = shared && !opsKvGet(NS_KNOWN_NETWORK, own) ? opsKvGet<Attempts>(NS_THROTTLE, shared) : null
    return all && all.lockedUntil > (mine?.lockedUntil ?? 0) ? all : mine
  },
  recordFailedAttempt(key, now, ttlMs) {
    const { own, shared } = keysFor(key)
    count(own, maxFailedAttempts(), now, ttlMs)
    if (shared)
      count(shared, maxFailedAttempts() * ADDRESS_CEILING_FACTOR, now, ttlMs)
  },
  // The framework clears a key once the right password or code was given.
  delete(key) {
    const { own, shared } = keysFor(key)
    opsKvDelete(NS_THROTTLE, own)
    if (shared)
      opsKvSet(NS_KNOWN_NETWORK, own, 1, KNOWN_NETWORK_SECONDS)
  },
}

RateLimiter.useStore(durableStore)

/** Seconds until `key` may be tried again, or 0 when it is not locked. */
export async function lockedForSeconds(key: string): Promise<number> {
  const entry = await durableStore.get(key.toLowerCase())
  return entry ? Math.max(0, Math.ceil((entry.lockedUntil - Date.now()) / 1000)) : 0
}
