import { randomBytes } from 'node:crypto'
import { log } from '@stacksjs/logging'
import { openSecret, sealSecret } from '../security/sealed-secret'
import { opsKvSet, opsKvTake } from '../sqlite-kv'

const NS_SECRET_REVEAL = 'holding_secret_reveal'
const REVEAL_TTL_SECONDS = 300
const SEAL_PURPOSE = 'secret-reveal:aes-256-gcm-v1'

export type RevealedSecretKind = 'webhook_created' | 'webhook_rotated' | 'key_created' | 'key_rotated' | 'control_room' | 'calendar_link'

interface StashedSecret {
  userId: number
  kind: RevealedSecretKind
  secret: string
}

/**
 * Hold a newly minted webhook secret or API key for one showing, when the
 * form was posted without JavaScript and the response has to be a redirect.
 * The token in the redirect is good once, for five minutes, and only for the
 * person who minted the secret. Until then it is stored sealed.
 */
export function stashSecretForReveal(farmId: number, userId: number, kind: RevealedSecretKind, secret: string): string {
  const token = randomBytes(24).toString('hex')
  opsKvSet<StashedSecret>(NS_SECRET_REVEAL, `${farmId}:${token}`, { userId, kind, secret: sealSecret(secret, SEAL_PURPOSE) }, REVEAL_TTL_SECONDS)
  return token
}

/** The stashed secret for this token, removed as it is read. */
export function takeSecretReveal(farmId: number, userId: number, token: string): { kind: RevealedSecretKind, secret: string } | null {
  if (!/^[a-f0-9]{48}$/.test(token))
    return null
  const stashed = opsKvTake<StashedSecret>(NS_SECRET_REVEAL, `${farmId}:${token}`)
  if (!stashed || stashed.userId !== userId || !stashed.secret)
    return null
  try {
    return { kind: stashed.kind, secret: openSecret(stashed.secret, SEAL_PURPOSE) }
  }
  catch (error) {
    log.warn(`[secret-reveal] a stashed secret of farm ${farmId} could not be opened: ${error instanceof Error ? error.message : String(error)}`)
    return null
  }
}
