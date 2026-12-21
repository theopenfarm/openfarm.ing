import { describe, expect, it } from 'bun:test'
import { generateKeyPairSync } from 'node:crypto'
import { pemEnvState, pemFromEnv } from '../../app/Support/security/pem-env'

const ed25519 = generateKeyPairSync('ed25519')
const privatePem = ed25519.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString()
const publicPem = ed25519.publicKey.export({ type: 'spki', format: 'pem' }).toString()

describe('PEM keys read from the environment', () => {
  it('reads a key stored with escaped line breaks, quotes or CRLF the same as the plain PEM', () => {
    for (const stored of [
      privatePem,
      privatePem.replace(/\n/g, '\\n'),
      `"${privatePem.replace(/\n/g, '\\n')}"`,
      privatePem.replace(/\n/g, '\r\n'),
      `  ${privatePem}  `,
    ]) {
      expect(pemFromEnv('KEY', { KEY: stored })).toBe(privatePem.trim())
      expect(pemEnvState('KEY', 'private', { KEY: stored })).toBe('ok')
    }
  })

  it('tells an unset key from one that is set but unusable', () => {
    expect(pemEnvState('KEY', 'private', {})).toBe('unset')
    expect(pemEnvState('KEY', 'private', { KEY: '   ' })).toBe('unset')
    expect(pemEnvState('KEY', 'private', { KEY: 'test-key' })).toBe('invalid')
    // A public key where a private one belongs, and a signing key of the wrong scheme.
    expect(pemEnvState('KEY', 'private', { KEY: publicPem })).toBe('invalid')
    const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs8', format: 'pem' }).toString()
    expect(pemEnvState('KEY', 'private', { KEY: rsa })).toBe('invalid')
    expect(pemEnvState('KEY', 'public', { KEY: publicPem.replace(/\n/g, '\\n') })).toBe('ok')
    expect(pemEnvState('KEY', 'certificate', { KEY: 'nope' })).toBe('invalid')
  })
})
