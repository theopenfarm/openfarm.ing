import { Buffer } from 'node:buffer'
import { createPrivateKey, createPublicKey, generateKeyPairSync, sign, verify } from 'node:crypto'

/**
 * Offline Ed25519 Edge Capability Entitlements for Air-Gapped Drones, Docks & Gateways.
 */

export interface EdgeEntitlementPayload {
  farmId: number
  hardwareId: string
  tier: 'starter' | 'pro' | 'cooperative' | 'enterprise'
  features: string[]
  issuedAt: string
  expiresAt: string
  issuer: string
}

let ephemeralKeyPair: { publicKeyPem: string, privateKeyPem: string } | null = null

function isProductionEnv(): boolean {
  return process.env.APP_ENV === 'production' || process.env.NODE_ENV === 'production'
}

export function getHoldingEntitlementKeyPair(): { publicKeyPem: string, privateKeyPem: string } {
  const envPriv = String(process.env.OPENFARM_ENTITLEMENT_PRIVATE_KEY_PEM ?? '').trim()
  if (envPriv) {
    const privObj = createPrivateKey(envPriv)
    const envPub = String(process.env.OPENFARM_ENTITLEMENT_PUBLIC_KEY_PEM ?? '').trim()
    const publicKeyPem = envPub || createPublicKey(privObj).export({ type: 'spki', format: 'pem' }).toString()
    return { publicKeyPem, privateKeyPem: envPriv }
  }
  if (isProductionEnv()) {
    throw new Error('OPENFARM_ENTITLEMENT_PRIVATE_KEY_PEM must be configured in production.')
  }
  if (!ephemeralKeyPair) {
    const { publicKey, privateKey } = generateKeyPairSync('ed25519')
    ephemeralKeyPair = {
      publicKeyPem: publicKey.export({ type: 'spki', format: 'pem' }).toString(),
      privateKeyPem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    }
  }
  return ephemeralKeyPair
}

export function signEdgeEntitlement(payload: EdgeEntitlementPayload, privateKeyPem?: string): string {
  const key = privateKeyPem ?? getHoldingEntitlementKeyPair().privateKeyPem
  const headerB64 = Buffer.from(JSON.stringify({ alg: 'Ed25519', typ: 'OF-EDGE-ENTITLEMENT-V1' })).toString('base64url')
  const bodyB64 = Buffer.from(JSON.stringify(payload)).toString('base64url')
  const signingInput = `${headerB64}.${bodyB64}`
  const sig = sign(null, Buffer.from(signingInput, 'utf8'), key)
  return `${signingInput}.${sig.toString('base64url')}`
}

export function verifyEdgeEntitlement(
  token: string,
  options: { publicKeyPem?: string, expectedFarmId?: number, expectedHardwareId?: string, requiredFeature?: string, nowMs?: number } = {},
): {
  valid: boolean
  payload?: EdgeEntitlementPayload
  daysRemaining?: number
  reason?: string
} {
  const parts = token.trim().split('.')
  if (parts.length !== 3) return { valid: false, reason: 'malformed_token' }
  const [h, b, s] = parts

  let header: { alg?: unknown, typ?: unknown }
  try {
    header = JSON.parse(Buffer.from(h!, 'base64url').toString('utf8')) as { alg?: unknown, typ?: unknown }
  }
  catch {
    return { valid: false, reason: 'malformed_header' }
  }
  if (header.alg !== 'Ed25519' || header.typ !== 'OF-EDGE-ENTITLEMENT-V1') {
    return { valid: false, reason: 'invalid_header' }
  }

  let pub = options.publicKeyPem?.trim() || String(process.env.OPENFARM_ENTITLEMENT_PUBLIC_KEY_PEM ?? '').trim()
  if (!pub) {
    try {
      pub = getHoldingEntitlementKeyPair().publicKeyPem
    }
    catch {
      return { valid: false, reason: 'missing_verification_key' }
    }
  }

  let sigOk = false
  try {
    sigOk = verify(null, Buffer.from(`${h}.${b}`, 'utf8'), pub, Buffer.from(s!, 'base64url'))
  }
  catch {
    sigOk = false
  }
  if (!sigOk) return { valid: false, reason: 'invalid_signature' }

  let payload: EdgeEntitlementPayload
  try {
    payload = JSON.parse(Buffer.from(b!, 'base64url').toString('utf8')) as EdgeEntitlementPayload
  }
  catch {
    return { valid: false, reason: 'malformed_payload' }
  }
  if (!payload || typeof payload !== 'object' || !Array.isArray(payload.features)) {
    return { valid: false, reason: 'malformed_payload' }
  }

  const nowMs = options.nowMs ?? Date.now()
  const expMs = Date.parse(payload.expiresAt)
  if (!Number.isFinite(expMs) || nowMs >= expMs) {
    return { valid: false, payload, daysRemaining: 0, reason: 'expired' }
  }
  if (options.expectedFarmId !== undefined && Number(payload.farmId) !== options.expectedFarmId) {
    return { valid: false, payload, reason: 'farm_mismatch' }
  }
  if (options.expectedHardwareId && payload.hardwareId !== options.expectedHardwareId) {
    return { valid: false, payload, reason: 'hardware_mismatch' }
  }
  if (options.requiredFeature && !payload.features.includes('*') && !payload.features.includes(options.requiredFeature)) {
    return { valid: false, payload, reason: 'feature_not_entitled' }
  }

  return {
    valid: true,
    payload,
    daysRemaining: Number(((expMs - nowMs) / 86_400_000).toFixed(1)),
  }
}
