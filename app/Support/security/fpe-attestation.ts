import { Buffer } from 'node:buffer'
import { createHmac, timingSafeEqual, verify } from 'node:crypto'
import { opsKvGet, opsKvSet } from '../sqlite-kv'
import { recordHoldingAudit } from './holding-audit'
import { requireAppKeyMaterial } from './key-material'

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
  /** Optional Ed25519 signature over canonical claim payload when device is enrolled. */
  signatureBase64?: string
  /** Optional enrolled device public key PEM for cryptographic claim proof. */
  enrolledPublicKeyPem?: string
  /** When true, fails closed if enrolledPublicKeyPem or signatureBase64 is missing. */
  requireSignature?: boolean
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
const MAX_IDENTIFIER_LEN = 128
const MAX_ALLOWED_MEASUREMENTS = 64
// Require full cryptographic digest lengths (SHA-256 = 64 hex, SHA-384 = 96 hex, SHA-512 = 128 hex).
const MEASUREMENT_HEX_RE = /^(?:[0-9a-f]{64}|[0-9a-f]{96}|[0-9a-f]{128})$/i
const NS_ATTESTATION_POLICY = 'holding_attestation_policy'

function deriveFpeKey(farmId: number): Buffer {
  return requireAppKeyMaterial(`fpe:farm:${farmId}`)
}

function createCtrHmacByteStream(key: Buffer, domain: string, value: string): () => number {
  let blockCounter = 0
  let block: Buffer = Buffer.alloc(0)
  let offset = 0
  return () => {
    if (offset >= block.length) {
      block = createHmac('sha256', key)
        .update(JSON.stringify(['openfarm.ing:fpe:v2', domain, value, blockCounter]), 'utf8')
        .digest()
      blockCounter += 1
      offset = 0
    }
    const byte = block[offset]!
    offset += 1
    return byte
  }
}

function sampleUnbiasedChar(nextByte: () => number, alphabet: string): string {
  const n = alphabet.length
  const limit = 256 - (256 % n)
  let b = nextByte()
  while (b >= limit) {
    b = nextByte()
  }
  return alphabet[b % n]!
}

export function pseudonymizeFarmIdentifier(
  farmId: number,
  rawIdentifier: string,
  options?: { preservePrefixLength?: number, domain?: string },
): string {
  const cleanId = String(rawIdentifier ?? '').slice(0, MAX_IDENTIFIER_LEN)
  const rawPrefix = options?.preservePrefixLength ?? 5
  const maxSafePrefix = Math.min(6, Math.floor(cleanId.length / 3))
  const preservePrefix = Number.isFinite(rawPrefix) ? Math.max(0, Math.min(maxSafePrefix, Math.floor(rawPrefix))) : Math.min(5, maxSafePrefix)
  const domain = String(options?.domain ?? 'openfarm.ing:id-fpe:v1').slice(0, 64)
  const prefix = cleanId.slice(0, preservePrefix)
  const body = cleanId.slice(preservePrefix)

  const key = deriveFpeKey(farmId)
  try {
    const nextByte = createCtrHmacByteStream(key, domain, cleanId)
    let out = prefix
    for (let i = 0; i < body.length; i++) {
      const ch = body[i]!
      if (ch >= '0' && ch <= '9') {
        out += sampleUnbiasedChar(nextByte, DIGITS)
      }
      else if (ch >= 'A' && ch <= 'Z') {
        out += sampleUnbiasedChar(nextByte, UPPER)
      }
      else if (ch >= 'a' && ch <= 'z') {
        out += sampleUnbiasedChar(nextByte, LOWER)
      }
      else {
        out += ch
      }
    }
    return out
  }
  finally {
    key.fill(0)
  }
}

export function verifyFarmIdentifierPseudonym(
  farmId: number,
  rawIdentifier: string,
  candidate: string,
  options?: { preservePrefixLength?: number, domain?: string },
): boolean {
  const expected = pseudonymizeFarmIdentifier(farmId, rawIdentifier, options)
  const a = Buffer.from(expected, 'utf8')
  const b = Buffer.from(String(candidate ?? ''), 'utf8')
  if (a.length !== b.length) return false
  return timingSafeEqual(a, b)
}

interface ParsedSemver {
  major: number
  minor: number
  patch: number
  prerelease: string[]
}

function parseSemver(v: string): ParsedSemver | null {
  const m = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/.exec(String(v ?? '').trim())
  if (!m) return null
  return {
    major: Number(m[1]),
    minor: Number(m[2]),
    patch: Number(m[3]),
    prerelease: m[4] ? m[4].split('.') : [],
  }
}

function compareSemver(a: ParsedSemver, b: ParsedSemver): number {
  if (a.major !== b.major) return a.major - b.major
  if (a.minor !== b.minor) return a.minor - b.minor
  if (a.patch !== b.patch) return a.patch - b.patch
  // SemVer 2.0 §11: a release without pre-release has higher precedence than one with pre-release
  if (a.prerelease.length === 0 && b.prerelease.length === 0) return 0
  if (a.prerelease.length === 0) return 1
  if (b.prerelease.length === 0) return -1
  const len = Math.max(a.prerelease.length, b.prerelease.length)
  for (let i = 0; i < len; i++) {
    const ai = a.prerelease[i]
    const bi = b.prerelease[i]
    if (ai === undefined) return -1
    if (bi === undefined) return 1
    if (ai === bi) continue
    const aNum = /^\d+$/.test(ai)
    const bNum = /^\d+$/.test(bi)
    if (aNum && bNum) return Number(ai) - Number(bi)
    if (aNum) return -1
    if (bNum) return 1
    return ai < bi ? -1 : 1
  }
  return 0
}

export function setHoldingAttestationPolicy(farmId: number, policy: HoldingAttestationPolicy, actor = 'holding-admin'): HoldingAttestationPolicy {
  const minVerRaw = String(policy.minFirmwareVersion ?? '2.4.0').trim()
  const parsedMin = parseSemver(minVerRaw)
  if (!parsedMin) {
    throw new RangeError(`Invalid minFirmwareVersion "${minVerRaw}"; expected strict SemVer (e.g. 2.4.0).`)
  }
  // Dropping a digest that cannot be read would lock out the devices the owner meant to allow.
  const measurements = policy.allowedMeasurementsSha256.map(s => String(s).trim().toLowerCase())
  if (measurements.length > MAX_ALLOWED_MEASUREMENTS)
    throw new RangeError(`A policy holds at most ${MAX_ALLOWED_MEASUREMENTS} measurements and ${measurements.length} were given.`)
  const unreadable = measurements.find(s => !MEASUREMENT_HEX_RE.test(s))
  if (unreadable !== undefined)
    throw new RangeError(`Measurement "${unreadable.slice(0, 80)}" is not a SHA-256, SHA-384 or SHA-512 digest in hex.`)
  const previous = getHoldingAttestationPolicy(farmId)
  const sanitized: HoldingAttestationPolicy = {
    minFirmwareVersion: minVerRaw,
    allowedMeasurementsSha256: measurements,
    requireSecureBoot: policy.requireSecureBoot !== false,
    requireDebugPortLocked: policy.requireDebugPortLocked !== false,
    maxAttestationAgeMs: policy.maxAttestationAgeMs !== undefined && Number.isFinite(policy.maxAttestationAgeMs)
      ? Math.max(10_000, Math.min(86_400_000, Math.floor(policy.maxAttestationAgeMs)))
      : 300_000,
  }
  const prevParsed = previous ? parseSemver(previous.minFirmwareVersion) : null
  const relaxed = Boolean(
    !sanitized.requireSecureBoot
    || !sanitized.requireDebugPortLocked
    || (prevParsed && compareSemver(parsedMin, prevParsed) < 0),
  )
  opsKvSet(NS_ATTESTATION_POLICY, `farm:${farmId}`, sanitized)
  recordHoldingAudit(farmId, {
    actor,
    action: relaxed ? 'security.device_attestation.policy_relaxed' : 'security.device_attestation.policy_update',
    target: `farm:${farmId}`,
    outcome: relaxed ? 'warn' : 'allow',
    metadata: {
      minFirmwareVersion: sanitized.minFirmwareVersion,
      measurementCount: sanitized.allowedMeasurementsSha256.length,
      requireSecureBoot: sanitized.requireSecureBoot,
      requireDebugPortLocked: sanitized.requireDebugPortLocked,
    },
  })
  return sanitized
}

export function getHoldingAttestationPolicy(farmId: number): HoldingAttestationPolicy | null {
  return opsKvGet<HoldingAttestationPolicy>(NS_ATTESTATION_POLICY, `farm:${farmId}`)
}

export function canonicalAttestationClaimBytes(claim: Pick<HoldingAttestationClaim, 'farmId' | 'deviceId' | 'firmwareVersion' | 'measurementSha256' | 'secureBootEnabled' | 'debugPortLocked' | 'attestedAtMs'>): Buffer {
  return Buffer.from(JSON.stringify([
    'openfarm.ing:attestation:v1',
    claim.farmId,
    claim.deviceId,
    claim.firmwareVersion,
    claim.measurementSha256.trim().toLowerCase(),
    Boolean(claim.secureBootEnabled),
    Boolean(claim.debugPortLocked),
    claim.attestedAtMs,
  ]), 'utf8')
}

export function evaluateEdgeDeviceAttestation(
  claim: HoldingAttestationClaim,
  policy: HoldingAttestationPolicy,
  nowMs = Date.now(),
): HoldingAttestationResult {
  const failures: string[] = []
  const reqBoot = policy.requireSecureBoot ?? true
  const reqDebug = policy.requireDebugPortLocked ?? true
  const rawMaxAge = policy.maxAttestationAgeMs ?? 300_000
  const maxAgeMs = Number.isFinite(rawMaxAge) && rawMaxAge > 0 ? Math.min(86_400_000, rawMaxAge) : 300_000

  const actual = parseSemver(claim.firmwareVersion)
  const minVer = parseSemver(policy.minFirmwareVersion)
  if (!actual || !minVer) {
    failures.push(`Invalid firmware semver "${claim.firmwareVersion}" (expected >= ${policy.minFirmwareVersion}).`)
  }
  else if (compareSemver(actual, minVer) < 0) {
    failures.push(`Firmware ${claim.firmwareVersion} is below minimum trusted version ${policy.minFirmwareVersion}.`)
  }

  const allowedList = (Array.isArray(policy.allowedMeasurementsSha256) ? policy.allowedMeasurementsSha256 : [])
    .slice(0, MAX_ALLOWED_MEASUREMENTS)
    .map(s => String(s).trim().toLowerCase())
    .filter(s => MEASUREMENT_HEX_RE.test(s))
  const allowed = new Set(allowedList)
  const candidateMeasurement = String(claim.measurementSha256 ?? '').trim().toLowerCase()
  if (!MEASUREMENT_HEX_RE.test(candidateMeasurement) || !allowed.has(candidateMeasurement)) {
    failures.push('Hardware PCR/boot measurement digest is not in the holding trusted allowlist.')
  }
  if (reqBoot && !claim.secureBootEnabled) {
    failures.push('Hardware secure boot is not enabled on edge controller.')
  }
  if (reqDebug && !claim.debugPortLocked) {
    failures.push('JTAG/SWD hardware debug interface is unlocked.')
  }

  if (!Number.isFinite(claim.attestedAtMs) || claim.attestedAtMs <= 0 || !Number.isFinite(nowMs)) {
    failures.push('Attestation timestamp attestedAtMs must be a positive finite epoch millisecond value.')
  }
  else {
    const ageMs = nowMs - claim.attestedAtMs
    if (ageMs > maxAgeMs || ageMs < -30_000) {
      failures.push(`Attestation report age (${Math.round(ageMs / 1000)} s) exceeds freshness window (${Math.round(maxAgeMs / 1000)} s).`)
    }
  }

  if (claim.requireSignature || claim.enrolledPublicKeyPem) {
    if (!claim.enrolledPublicKeyPem) {
      failures.push('Enrolled edge device public key is missing or revoked.')
    }
    else if (!claim.signatureBase64) {
      failures.push('Enrolled edge device requires a cryptographic Ed25519 attestation signature.')
    }
    else {
      try {
        const sigBuf = Buffer.from(claim.signatureBase64, 'base64')
        const ok = sigBuf.length === 64 && verify(null, canonicalAttestationClaimBytes(claim), claim.enrolledPublicKeyPem, sigBuf)
        if (!ok) {
          failures.push('Ed25519 edge device attestation signature verification failed.')
        }
      }
      catch {
        failures.push('Malformed edge device attestation signature or enrolled public key.')
      }
    }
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
