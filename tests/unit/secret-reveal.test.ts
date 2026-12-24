import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { stashSecretForReveal, takeSecretReveal } from '../../app/Support/integrations/secret-reveal'
import { configureOperationalStorePath, opsKvRows, opsKvSet } from '../../app/Support/sqlite-kv'

describe('one-time reveal of a secret minted without JavaScript', () => {
  beforeEach(() => {
    configureOperationalStorePath(':memory:')
  })

  afterEach(() => {
    configureOperationalStorePath(null)
  })

  it('shows the secret once, to the person who minted it, on their holding', () => {
    const token = stashSecretForReveal(41, 7, 'webhook_rotated', 'whsec_new_secret')
    expect(token).toMatch(/^[a-f0-9]{48}$/)
    expect(takeSecretReveal(42, 7, token)).toBeNull()
    expect(takeSecretReveal(41, 7, 'not-a-token')).toBeNull()
    expect(takeSecretReveal(41, 7, token)).toEqual({ kind: 'webhook_rotated', secret: 'whsec_new_secret' })
    expect(takeSecretReveal(41, 7, token)).toBeNull()
  })

  it('keeps the secret sealed while it waits, and answers nothing when it was changed', () => {
    const token = stashSecretForReveal(41, 7, 'key_created', 'of_live_plaintext')
    const [row] = opsKvRows('holding_secret_reveal')
    expect(row!.valueJson).not.toContain('of_live_plaintext')
    const changed = JSON.parse(row!.valueJson) as { secret: string }
    opsKvSet('holding_secret_reveal', row!.key, { ...changed, secret: `${changed.secret.slice(0, -2)}${changed.secret.endsWith('00') ? '11' : '00'}` }, 300)
    expect(takeSecretReveal(41, 7, token)).toBeNull()
  })

  it('never shows the secret to someone else, and spends the token on the attempt', () => {
    const token = stashSecretForReveal(41, 7, 'key_created', 'of_live_plaintext')
    expect(takeSecretReveal(41, 8, token)).toBeNull()
    expect(takeSecretReveal(41, 7, token)).toBeNull()
  })

  it('forgets a secret nobody came back for after five minutes', () => {
    const realNow = Date.now
    const token = stashSecretForReveal(41, 7, 'key_rotated', 'of_live_later')
    try {
      Date.now = () => realNow() + 301_000
      expect(takeSecretReveal(41, 7, token)).toBeNull()
    }
    finally {
      Date.now = realNow
    }
  })
})
