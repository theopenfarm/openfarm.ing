import { Buffer } from 'node:buffer'
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { requireAppKeyMaterial } from './key-material'

/**
 * Secrets the operational store has to give back later, sealed with the app
 * key so a copy of the database does not show them. `purpose` separates the
 * uses: a value sealed for one cannot be opened as another.
 */
const SEALED_PREFIX = 'enc:v1:'

export function isSealed(stored: string): boolean {
  return stored.startsWith(SEALED_PREFIX)
}

/** Seal a secret. One that is sealed already is answered as it is. */
export function sealSecret(plaintext: string, purpose: string): string {
  if (!plaintext || isSealed(plaintext))
    return plaintext
  const key = requireAppKeyMaterial(purpose)
  try {
    const iv = randomBytes(12)
    const cipher = createCipheriv('aes-256-gcm', key, iv, { authTagLength: 16 })
    const ct = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()])
    return `${SEALED_PREFIX}${iv.toString('hex')}:${cipher.getAuthTag().toString('hex')}:${ct.toString('hex')}`
  }
  finally {
    key.fill(0)
  }
}

/** Open a sealed secret. Throws when it was changed, or sealed with another key. One stored before sealing is answered as it is. */
export function openSecret(stored: string, purpose: string): string {
  if (!stored || !isSealed(stored))
    return stored
  const key = requireAppKeyMaterial(purpose)
  try {
    const parts = stored.slice(SEALED_PREFIX.length).split(':')
    if (parts.length !== 3)
      throw new Error('Malformed sealed secret')
    const [ivHex, tagHex, ctHex] = parts as [string, string, string]
    if (!/^[0-9a-f]{24}$/i.test(ivHex) || !/^[0-9a-f]{32}$/i.test(tagHex) || !/^[0-9a-f]*$/i.test(ctHex))
      throw new Error('Invalid IV or auth tag in sealed secret')
    const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(ivHex, 'hex'), { authTagLength: 16 })
    decipher.setAuthTag(Buffer.from(tagHex, 'hex'))
    return Buffer.concat([decipher.update(Buffer.from(ctHex, 'hex')), decipher.final()]).toString('utf8')
  }
  finally {
    key.fill(0)
  }
}
