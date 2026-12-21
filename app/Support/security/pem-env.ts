import type { KeyObject } from 'node:crypto'
import process from 'node:process'
import { createPrivateKey, createPublicKey } from 'node:crypto'

/**
 * Every PEM the app reads from its environment goes through here, so a key
 * stored with its line breaks written as `\n` (how a one-line env value
 * usually carries a PEM), wrapped in quotes, or with CRLF line ends reads the
 * same everywhere, and the production posture check judges a key exactly as
 * the code that uses it will.
 */
export function pemFromEnv(name: string, env: Record<string, string | undefined> = process.env): string {
  let value = String(env[name] ?? '').trim()
  if (value.length >= 2 && (value[0] === '"' || value[0] === '\'') && value.at(-1) === value[0])
    value = value.slice(1, -1).trim()
  return value.replace(/\\r\\n|\\n/g, '\n').replace(/\r\n/g, '\n').trim()
}

export type PemKind = 'private' | 'public' | 'certificate'

/** The parsed key, or null when the value is not a usable key of that kind. */
export function parsePem(pem: string, kind: Exclude<PemKind, 'certificate'>): KeyObject | null {
  try {
    return kind === 'private' ? createPrivateKey(pem) : createPublicKey(pem)
  }
  catch {
    return null
  }
}

/**
 * Whether the named variable holds a usable key: 'unset', 'invalid' or 'ok'.
 * A private key also has to be Ed25519, the only signature scheme the app
 * signs with.
 */
export function pemEnvState(name: string, kind: PemKind, env: Record<string, string | undefined> = process.env): 'unset' | 'invalid' | 'ok' {
  const pem = pemFromEnv(name, env)
  if (!pem)
    return 'unset'
  if (kind === 'certificate')
    return /-----BEGIN CERTIFICATE-----[\s\S]+-----END CERTIFICATE-----/.test(pem) ? 'ok' : 'invalid'
  const key = parsePem(pem, kind)
  if (!key)
    return 'invalid'
  if (kind === 'private' && key.asymmetricKeyType !== 'ed25519')
    return 'invalid'
  return 'ok'
}
