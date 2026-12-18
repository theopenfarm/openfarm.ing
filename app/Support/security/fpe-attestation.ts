import { Buffer } from 'node:buffer'
import { createHash, createHmac, timingSafeEqual } from 'node:crypto'
import { recordHoldingAudit } from './holding-audit'

/**
 * Deterministic Format-Preserving Farm Identifier Pseudonymizer (Betriebsnummer /
 * HIT-Nummer / Animal Ear Tags) & Declarative Edge Device Attestation Policy Gate.
 */

export interface HoldingAttestationClaim {
  farmId: number
  deviceId: string
  firmwareVersion: string
  measurementSha256: string
  secureBootEnabled: boolean
  debugPortLocked: boolean
  attestedAtMs: number
  actor?: string
}

export interface HoldingAttestationPolicy {
  minFirmwareVersion: string
  allowedMeasurementsSha256: readonly string[]
  requireSecureBoot?: boolean
  requireDebugPortLocked?: boolean
  maxAttestationAgeMs?: number
}

export interface HoldingAttestationResult {
  trusted: boolean
  deviceId: string
  failures: string[]
}

const DIGITS = '0123456789'
const UPPER = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'
const LOWER = 'abcdefghijklmnopqrstuvwxyz'

function deriveFpeKey(farmId: number): Buffer {
  const base = process.env.APP_KEY || 'openfarming-dev-fpe-key'
  return createHash('sha256').update(`openfarm.ing:fpe:${base}:farm:${farmId}`, 'utf8').digest()
}

export function pseudonymizeFarmIdentifier(
  farmId: number,
  rawIdentifier: string,
  options?: { preservePrefixLength?: number, domain?: string },
): string {
  const preservePrefix = Math.max(0, options?.preservePrefixLength ?? 5)
  const domain = options?.domain ?? 'openfarm.ing:id-fpe:v1'
  const prefix = rawIdentifier.slice(0, preservePrefix)
  const body = rawIdentifier.slice(preservePrefix)
  const digest = createHmac('sha256', deriveFpeKey(farmId)).update(`${domain}:${rawIdentifier}`, 'utf8').digest()

  let out = prefix
  let idx = 0
  for (let i = 0; i < body.length; i++) {
    const ch = body[i]!
    const byteVal = digest[idx % digest.length]! ^ ((idx * 31) & 0xff)
    if (ch >= '0' && ch <= '9') {
      out += DIGITS[byteVal % DIGITS.length]!
      idx += 1
    }
    else if (ch >= 'A' && ch <= 'Z') {
      out += UPPER[byteVal % UPPER.length]!
      idx += 1
    }
    else if (ch >= 'a' && ch <= 'z') {
      out += LOWER[byteVal % LOWER.length]!
      idx += 1
    }
    else {
      out += ch
    }
  }
  return out
}

export function verifyFarmIdentifierPseudonym(
  farmId: number,
  rawIdentifier: string,
  candidate: string,
  options?: { preservePrefixLength?: number, domain?: string },
): boolean {
  const expected = pseudonymizeFarmIdentifier(farmId, rawIdentifier, options)
  const a = Buffer.from(expected, 'utf8')
  const b = Buffer.from(candidate, 'utf8')
  if (a.length !== b.length) return false
  return timingSafeEqual(a, b)
}

function parseSemver(v: string): [number, number, number] | null {
  const m = /^v?(\d+)\.(\d+)\.(\d+)/.exec(v.trim())
  if (!m) return null
  return [Number(m[1]), Number(m[2]), Number(m[3])]
}

function compareSemver(a: [number, number, number], b: [number, number, number]): number {
  for (let i = 0; i < 3; i++) {
    if (a[i]! !== b[i]!) return a[i]! - b[i]!
  }
  return 0
}

export function evaluateEdgeDeviceAttestation(
  claim: HoldingAttestationClaim,
  policy: HoldingAttestationPolicy,
  nowMs = Date.now(),
): HoldingAttestationResult {
  const failures: string[] = []
  const reqBoot = policy.requireSecureBoot ?? true
  const reqDebug = policy.requireDebugPortLocked ?? true
  const maxAgeMs = policy.maxAttestationAgeMs ?? 300_000

  const actual = parseSemver(claim.firmwareVersion)
  const minVer = parseSemver(policy.minFirmwareVersion)
  if (!actual || !minVer) {
    failures.push(`Invalid firmware semver "${claim.firmwareVersion}" (expected >= ${policy.minFirmwareVersion}).`)
  }
  else if (compareSemver(actual, minVer) < 0) {
    failures.push(`Firmware ${claim.firmwareVersion} is below minimum trusted version ${policy.minFirmwareVersion}.`)
  }

  const allowed = new Set(policy.allowedMeasurementsSha256.map(s => s.trim().toLowerCase()))
  if (!allowed.has(claim.measurementSha256.trim().toLowerCase())) {
    failures.push('Hardware PCR/boot measurement digest is not in the holding trusted allowlist.')
  }
  if (reqBoot && !claim.secureBootEnabled) {
    failures.push('Hardware secure boot is not enabled on edge controller.')
  }
  if (reqDebug && !claim.debugPortLocked) {
    failures.push('JTAG/SWD hardware debug interface is unlocked.')
  }

  const ageMs = nowMs - claim.attestedAtMs
  if (ageMs > maxAgeMs || ageMs < -30_000) {
    failures.push(`Attestation report age (${Math.round(ageMs / 1000)} s) exceeds freshness window (${Math.round(maxAgeMs / 1000)} s).`)
  }

  const trusted = failures.length === 0
  recordHoldingAudit(claim.farmId, {
    actor: claim.actor ?? 'edge-attestation',
    action: 'security.device_attestation.evaluate',
    target: claim.deviceId,
    outcome: trusted ? 'allow' : 'deny',
    metadata: { firmwareVersion: claim.firmwareVersion, failureCount: failures.length },
  })

  return {
    trusted,
    deviceId: claim.deviceId,
    failures,
  }
}
