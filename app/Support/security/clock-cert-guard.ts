import { X509Certificate } from 'node:crypto'

/**
 * Edge RTC Clock-Skew Guard & X.509 mTLS Certificate Chain / Expiry Validator.
 */

export interface EdgeClockSkewInput {
  deviceId: string
  deviceTimestampMs: number
  referenceNowMs?: number
  maxPastSkewMs?: number
  maxFutureSkewMs?: number
}

export interface EdgeClockSkewResult {
  deviceId: string
  accepted: boolean
  skewMs: number
  direction: 'in_bounds' | 'too_old' | 'too_far_future' | 'invalid'
  reason?: string
}

export interface DockCertValidationResult {
  valid: boolean
  subject: string
  issuer: string
  fingerprint256: string
  remainingDays: number
  failures: string[]
}

export function evaluateEdgeClockSkew(input: EdgeClockSkewInput): EdgeClockSkewResult {
  if (!Number.isFinite(input.deviceTimestampMs) || input.deviceTimestampMs <= 0) {
    return {
      deviceId: input.deviceId,
      accepted: false,
      skewMs: 0,
      direction: 'invalid',
      reason: 'Edge device timestamp must be a positive finite epoch millisecond value.',
    }
  }
  const nowMs = input.referenceNowMs ?? Date.now()
  const maxPast = Math.max(0, input.maxPastSkewMs ?? 5_000)
  const maxFuture = Math.max(0, input.maxFutureSkewMs ?? 2_000)
  const skewMs = input.deviceTimestampMs - nowMs

  if (skewMs < -maxPast) {
    return {
      deviceId: input.deviceId,
      accepted: false,
      skewMs,
      direction: 'too_old',
      reason: `Edge RTC lags server by ${Math.abs(skewMs)} ms (limit ${maxPast} ms); re-sync GNSS/NTP clock.`,
    }
  }
  if (skewMs > maxFuture) {
    return {
      deviceId: input.deviceId,
      accepted: false,
      skewMs,
      direction: 'too_far_future',
      reason: `Edge RTC leads server by ${skewMs} ms (limit ${maxFuture} ms); check RTC drift.`,
    }
  }

  return {
    deviceId: input.deviceId,
    accepted: true,
    skewMs,
    direction: 'in_bounds',
  }
}

export function evaluateDockCertificateChain(input: {
  leafCertPem: string
  caCertPem?: string
  expectedHost?: string
  minRemainingDays?: number
  nowMs?: number
}): DockCertValidationResult {
  const failures: string[] = []
  const nowMs = input.nowMs ?? Date.now()
  const minDays = input.minRemainingDays ?? 30

  let leaf: X509Certificate
  try {
    leaf = new X509Certificate(input.leafCertPem)
  }
  catch {
    return {
      valid: false,
      subject: '',
      issuer: '',
      fingerprint256: '',
      remainingDays: 0,
      failures: ['Unable to parse leaf X.509 PEM certificate.'],
    }
  }

  const fromMs = Date.parse(leaf.validFrom)
  const toMs = Date.parse(leaf.validTo)
  const remainingDays = Number.isFinite(toMs) ? Math.floor((toMs - nowMs) / 86_400_000) : 0

  if (Number.isFinite(fromMs) && nowMs < fromMs) {
    failures.push(`Certificate not yet valid (validFrom ${leaf.validFrom}).`)
  }
  if (Number.isFinite(toMs) && nowMs >= toMs) {
    failures.push(`Certificate expired on ${leaf.validTo}.`)
  }
  else if (remainingDays < minDays) {
    failures.push(`Certificate expires in ${remainingDays} days (below ${minDays}-day renewal policy).`)
  }

  if (input.expectedHost && !leaf.checkHost(input.expectedHost)) {
    failures.push(`Certificate SAN/CN does not match expected host "${input.expectedHost}".`)
  }

  if (input.caCertPem) {
    try {
      const ca = new X509Certificate(input.caCertPem)
      if (!leaf.checkIssued(ca) || !leaf.verify(ca.publicKey)) {
        failures.push('Leaf certificate signature does not chain to the supplied holding CA.')
      }
    }
    catch {
      failures.push('Unable to parse CA X.509 PEM certificate.')
    }
  }

  return {
    valid: failures.length === 0,
    subject: leaf.subject,
    issuer: leaf.issuer,
    fingerprint256: leaf.fingerprint256,
    remainingDays,
    failures,
  }
}
