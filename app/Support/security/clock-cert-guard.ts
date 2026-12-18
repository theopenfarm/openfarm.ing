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
  const rawMaxPast = input.maxPastSkewMs ?? 5_000
  const rawMaxFuture = input.maxFutureSkewMs ?? 2_000
  if (!Number.isFinite(nowMs) || nowMs <= 0 || !Number.isFinite(rawMaxPast) || rawMaxPast < 0 || !Number.isFinite(rawMaxFuture) || rawMaxFuture < 0) {
    return {
      deviceId: input.deviceId,
      accepted: false,
      skewMs: 0,
      direction: 'invalid',
      reason: 'Reference clock and skew bounds must be finite non-negative numbers.',
    }
  }
  const skewMs = input.deviceTimestampMs - nowMs

  if (skewMs < -rawMaxPast) {
    return {
      deviceId: input.deviceId,
      accepted: false,
      skewMs,
      direction: 'too_old',
      reason: `Edge RTC lags server by ${Math.abs(skewMs)} ms (limit ${rawMaxPast} ms); re-sync GNSS/NTP clock.`,
    }
  }
  if (skewMs > rawMaxFuture) {
    return {
      deviceId: input.deviceId,
      accepted: false,
      skewMs,
      direction: 'too_far_future',
      reason: `Edge RTC leads server by ${skewMs} ms (limit ${rawMaxFuture} ms); check RTC drift.`,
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
  allowUnanchoredLeaf?: boolean
  expectedHost?: string
  minRemainingDays?: number
  nowMs?: number
}): DockCertValidationResult {
  const failures: string[] = []
  const nowMs = input.nowMs ?? Date.now()
  const minDays = input.minRemainingDays ?? 30

  if (!Number.isFinite(nowMs) || nowMs <= 0) {
    failures.push('Validation clock nowMs must be a positive finite epoch millisecond value.')
  }
  if (!Number.isFinite(minDays) || minDays < 0) {
    failures.push('minRemainingDays must be a finite non-negative number.')
  }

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
      failures: [...failures, 'Unable to parse leaf X.509 PEM certificate.'],
    }
  }

  const fromMs = Date.parse(leaf.validFrom)
  const toMs = Date.parse(leaf.validTo)
  const remainingDays = Number.isFinite(toMs) && Number.isFinite(nowMs) ? Math.floor((toMs - nowMs) / 86_400_000) : 0

  if (!Number.isFinite(fromMs) || !Number.isFinite(toMs)) {
    failures.push('Leaf certificate has invalid validity dates.')
  }
  else if (Number.isFinite(nowMs)) {
    if (nowMs < fromMs) {
      failures.push(`Certificate not yet valid (validFrom ${leaf.validFrom}).`)
    }
    if (nowMs >= toMs) {
      failures.push(`Certificate expired on ${leaf.validTo}.`)
    }
    else if (Number.isFinite(minDays) && remainingDays < minDays) {
      failures.push(`Certificate expires in ${remainingDays} days (below ${minDays}-day renewal policy).`)
    }
  }

  if (input.expectedHost && !leaf.checkHost(input.expectedHost)) {
    failures.push(`Certificate SAN/CN does not match expected host "${input.expectedHost}".`)
  }

  if (!input.caCertPem && !input.allowUnanchoredLeaf) {
    failures.push('Trusted holding CA certificate (caCertPem) is required to validate leaf certificate chain.')
  }
  else if (input.caCertPem) {
    try {
      const ca = new X509Certificate(input.caCertPem)
      if (!ca.ca) {
        failures.push('CA certificate does not assert BasicConstraints CA:TRUE.')
      }
      const caFromMs = Date.parse(ca.validFrom)
      const caToMs = Date.parse(ca.validTo)
      if (!Number.isFinite(caFromMs) || !Number.isFinite(caToMs)) {
        failures.push('CA certificate has invalid validity dates.')
      }
      else if (Number.isFinite(nowMs)) {
        if (nowMs < caFromMs) {
          failures.push(`CA certificate is not yet valid (validFrom ${ca.validFrom}).`)
        }
        if (nowMs >= caToMs) {
          failures.push(`CA certificate expired on ${ca.validTo}.`)
        }
      }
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
