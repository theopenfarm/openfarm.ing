/**
 * EASA Direct Remote ID (ASD-STAN prEN 4709-002 / ASTM F3411)
 * Broadcast Frame Builder & Operator-ID Checksum Validator.
 */

export interface EasaRemoteIdInput {
  operatorRegistrationId: string // e.g. DEU87awd3op2k1v-a (base 15 chars + optional checksum/pin)
  uasSerialNumber: string // ANSI/CTA-2063-A 20-char serial
  latitude: number
  longitude: number
  altitudeAglM: number
  groundSpeedMs: number
  takeoffLatitude: number
  takeoffLongitude: number
  emergencyStatus: 'none' | 'declared' | 'c2_lost' | 'geofence_breach'
  timestampIso?: string
}

export interface EasaRemoteIdEvaluation {
  compliant: boolean
  operatorIdValid: boolean
  serialValid: boolean
  broadcastFrame: Record<string, unknown>
  issues: string[]
}

const BASE36 = '0123456789abcdefghijklmnopqrstuvwxyz'
const EU_OPERATOR_BROADCAST_RE = /^[A-Z]{3}[a-z0-9]{13}$/
const EU_OPERATOR_WITH_PIN_RE = /^([A-Z]{3}[a-z0-9]{13})-[a-z0-9]{1,3}$/i
const CTA2063_SERIAL_RE = /^[0-9A-HJ-NP-Z]{10,20}$/

const VALID_EMERGENCY_STATUSES = new Set(['none', 'declared', 'c2_lost', 'geofence_breach'])

export function computeEasaLuhnMod36CheckChar(base12: string): string {
  const lower = base12.toLowerCase()
  let factor = 2
  let sum = 0
  for (let i = lower.length - 1; i >= 0; i--) {
    const codePoint = BASE36.indexOf(lower[i]!)
    if (codePoint < 0)
      return ''
    let addend = factor * codePoint
    factor = factor === 2 ? 1 : 2
    addend = Math.floor(addend / 36) + (addend % 36)
    sum += addend
  }
  const remainder = sum % 36
  const checkCodePoint = (36 - remainder) % 36
  return BASE36[checkCodePoint] ?? ''
}

export function verifyEasaOperatorIdChecksum(operatorBroadcastId: string): boolean {
  if (!EU_OPERATOR_BROADCAST_RE.test(operatorBroadcastId))
    return false
  const base12 = operatorBroadcastId.slice(3, 15)
  const checkChar = operatorBroadcastId.slice(15, 16)
  return computeEasaLuhnMod36CheckChar(base12) === checkChar
}

export function evaluateEasaRemoteId(input: EasaRemoteIdInput): EasaRemoteIdEvaluation {
  const issues: string[] = []
  const rawOpId = typeof input.operatorRegistrationId === 'string' ? input.operatorRegistrationId.trim() : ''
  const serial = typeof input.uasSerialNumber === 'string' ? input.uasSerialNumber.trim().toUpperCase() : ''

  let broadcastOpId = ''
  let operatorIdValid = false
  const pinMatch = EU_OPERATOR_WITH_PIN_RE.exec(rawOpId)
  if (pinMatch) {
    // Strip the secret 3-char PIN so it is never leaked into the broadcast frame, and flag the violation.
    broadcastOpId = pinMatch[1]!
    issues.push('EASA Operator Registration ID contains a secret -xxx PIN suffix; strip the PIN before Remote ID broadcast.')
  }
  else if (EU_OPERATOR_BROADCAST_RE.test(rawOpId)) {
    broadcastOpId = rawOpId
    if (verifyEasaOperatorIdChecksum(broadcastOpId)) {
      operatorIdValid = true
    }
    else {
      issues.push('EASA Operator Registration ID failed Luhn-mod-36 checksum verification on the 16th character.')
    }
  }
  else {
    issues.push('Invalid EASA Operator Registration ID format (expected exact 16-char ^[A-Z]{3}[a-z0-9]{13}$ without secret PIN suffix).')
  }
  const serialValid = CTA2063_SERIAL_RE.test(serial)
  if (!serialValid) {
    issues.push('UAS serial number fails ANSI/CTA-2063-A format check (10-20 alphanumeric excluding I/O).')
  }
  if (!VALID_EMERGENCY_STATUSES.has(input.emergencyStatus)) {
    issues.push(`Unrecognized EASA Remote ID emergencyStatus "${String(input.emergencyStatus)}".`)
  }
  const coordsOk = Number.isFinite(input.latitude)
    && Number.isFinite(input.longitude)
    && Number.isFinite(input.takeoffLatitude)
    && Number.isFinite(input.takeoffLongitude)
    && Math.abs(input.latitude) <= 90
    && Math.abs(input.longitude) <= 180
    && Math.abs(input.takeoffLatitude) <= 90
    && Math.abs(input.takeoffLongitude) <= 180
  if (!coordsOk) {
    issues.push('Invalid or non-finite WGS84 drone or takeoff coordinates.')
  }
  if (!Number.isFinite(input.altitudeAglM) || input.altitudeAglM < 0 || input.altitudeAglM > 120) {
    issues.push(`Altitude (${input.altitudeAglM} m AGL) exceeds EASA 120 m AGL Open Category ceiling (or is negative/non-finite).`)
  }
  if (!Number.isFinite(input.groundSpeedMs) || input.groundSpeedMs < 0) {
    issues.push('Invalid negative or non-finite groundSpeedMs telemetry.')
  }

  return {
    compliant: issues.length === 0,
    operatorIdValid,
    serialValid,
    broadcastFrame: {
      standard: 'ASD-STAN-prEN-4709-002',
      operatorId: broadcastOpId,
      uasId: serial,
      position: {
        lat: Number.isFinite(input.latitude) ? Number(input.latitude.toFixed(6)) : 0,
        lon: Number.isFinite(input.longitude) ? Number(input.longitude.toFixed(6)) : 0,
        altAglM: Number.isFinite(input.altitudeAglM) ? input.altitudeAglM : 0,
      },
      takeoff: {
        lat: Number.isFinite(input.takeoffLatitude) ? Number(input.takeoffLatitude.toFixed(6)) : 0,
        lon: Number.isFinite(input.takeoffLongitude) ? Number(input.takeoffLongitude.toFixed(6)) : 0,
      },
      groundSpeedMs: Number.isFinite(input.groundSpeedMs) ? Number(input.groundSpeedMs.toFixed(1)) : 0,
      emergencyStatus: VALID_EMERGENCY_STATUSES.has(input.emergencyStatus) ? input.emergencyStatus : 'declared',
      timestamp: typeof input.timestampIso === 'string' && input.timestampIso.trim() ? input.timestampIso : new Date().toISOString(),
    },
    issues,
  }
}
