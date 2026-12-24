/**
 * EASA Direct Remote ID (ASD-STAN prEN 4709-002 / ASTM F3411)
 * Broadcast Frame Builder & Operator-ID Checksum Validator.
 */

export interface EasaRemoteIdInput {
  /**
   * The operator registration number: the full number as issued (EASA's
   * example is FIN87astrdge12k8-xyz), or only its 16-character public part.
   */
  operatorRegistrationId: string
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
  /**
   * Whether the check character was verified. It covers the three private
   * characters, so only a full registration number can be checked; a public
   * 16-character ID is accepted on its format alone.
   */
  checksumVerified: boolean
  serialValid: boolean
  broadcastFrame: Record<string, unknown>
  issues: string[]
}

const BASE36 = '0123456789abcdefghijklmnopqrstuvwxyz'
const EU_OPERATOR_BROADCAST_RE = /^[A-Z]{3}[a-z0-9]{13}$/
/** The full number as issued: country, 12 characters, check character, then the 3 private characters. */
const EU_OPERATOR_FULL_RE = /^([A-Z]{3})([a-z0-9]{12})([a-z0-9])-([a-z0-9]{3})$/
/** Four characters of manufacturer code, one that says how long the rest is (1 to 9, A to F for 10 to 15), and the rest. */
const CTA2063_SERIAL_RE = /^[0-9A-HJ-NP-Z]{4}([1-9A-F])([0-9A-HJ-NP-Z]{1,15})$/

/** Whether a serial number is one ANSI/CTA-2063-A allows. */
export function isCta2063Serial(serial: string): boolean {
  const match = CTA2063_SERIAL_RE.exec(serial)
  return match !== null && match[2]!.length === Number.parseInt(match[1]!, 16)
}

const VALID_EMERGENCY_STATUSES = new Set(['none', 'declared', 'c2_lost', 'geofence_breach'])

/** Luhn mod 36 check character over `chars`, the rightmost doubled first (EN 4709-002). */
export function computeEasaLuhnMod36CheckChar(chars: string): string {
  const lower = chars.toLowerCase()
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

/**
 * Verify a full operator registration number. Its check character is computed
 * over the 12 base characters followed by the 3 private ones, so the public
 * 16-character ID alone cannot be verified and is refused here.
 */
export function verifyEasaOperatorIdChecksum(fullRegistrationNumber: string): boolean {
  const match = EU_OPERATOR_FULL_RE.exec(fullRegistrationNumber)
  if (!match)
    return false
  const [, , base12, checkChar, secret] = match
  return computeEasaLuhnMod36CheckChar(`${base12}${secret}`) === checkChar
}

export function evaluateEasaRemoteId(input: EasaRemoteIdInput): EasaRemoteIdEvaluation {
  const issues: string[] = []
  const typedOpId = typeof input.operatorRegistrationId === 'string' ? input.operatorRegistrationId.trim() : ''
  // The country code is upper case and the rest lower case, however it was typed.
  const rawOpId = `${typedOpId.slice(0, 3).toUpperCase()}${typedOpId.slice(3).toLowerCase()}`
  const serial = typeof input.uasSerialNumber === 'string' ? input.uasSerialNumber.trim().toUpperCase() : ''

  let broadcastOpId = ''
  let operatorIdValid = false
  let checksumVerified = false
  const full = EU_OPERATOR_FULL_RE.exec(rawOpId)
  if (full) {
    // Only the public part is ever broadcast; the private characters stay out of the frame.
    broadcastOpId = `${full[1]}${full[2]}${full[3]}`
    checksumVerified = verifyEasaOperatorIdChecksum(rawOpId)
    operatorIdValid = checksumVerified
    if (!checksumVerified)
      issues.push('EASA operator registration number failed its Luhn mod 36 check: re-enter it as issued.')
  }
  else if (EU_OPERATOR_BROADCAST_RE.test(rawOpId)) {
    broadcastOpId = rawOpId
    operatorIdValid = true
  }
  else {
    issues.push('Invalid EASA operator registration number (expected a 16-character public ID such as FIN87astrdge12k8, or the full number with its private characters, FIN87astrdge12k8-xyz).')
  }
  const serialValid = isCta2063Serial(serial)
  if (!serialValid) {
    issues.push('UAS serial number fails ANSI/CTA-2063-A format check (4-character manufacturer code, 1 length character, then that many letters and digits, never I or O).')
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
    checksumVerified,
    serialValid,
    broadcastFrame: {
      standard: 'ASD-STAN-prEN-4709-002',
      operatorId: broadcastOpId,
      uasId: serial,
      position: {
        lat: Number.isFinite(input.latitude) ? Number(input.latitude.toFixed(6)) : null,
        lon: Number.isFinite(input.longitude) ? Number(input.longitude.toFixed(6)) : null,
        altAglM: Number.isFinite(input.altitudeAglM) ? input.altitudeAglM : null,
      },
      takeoff: {
        lat: Number.isFinite(input.takeoffLatitude) ? Number(input.takeoffLatitude.toFixed(6)) : null,
        lon: Number.isFinite(input.takeoffLongitude) ? Number(input.takeoffLongitude.toFixed(6)) : null,
      },
      groundSpeedMs: Number.isFinite(input.groundSpeedMs) ? Number(input.groundSpeedMs.toFixed(1)) : null,
      emergencyStatus: VALID_EMERGENCY_STATUSES.has(input.emergencyStatus) ? input.emergencyStatus : 'declared',
      timestamp: typeof input.timestampIso === 'string' && input.timestampIso.trim() ? input.timestampIso : new Date().toISOString(),
    },
    issues,
  }
}
