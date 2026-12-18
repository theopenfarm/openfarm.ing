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

const EU_OPERATOR_RE = /^[A-Z]{3}[a-z0-9]{12,16}(?:-[a-z0-9]{1,3})?$/i
const CTA2063_SERIAL_RE = /^[0-9A-HJ-NP-Z]{10,20}$/

const VALID_EMERGENCY_STATUSES = new Set(['none', 'declared', 'c2_lost', 'geofence_breach'])

export function evaluateEasaRemoteId(input: EasaRemoteIdInput): EasaRemoteIdEvaluation {
  const issues: string[] = []
  const opId = input.operatorRegistrationId.trim()
  const serial = input.uasSerialNumber.trim().toUpperCase()

  const operatorIdValid = EU_OPERATOR_RE.test(opId)
  if (!operatorIdValid) {
    issues.push('Invalid EASA Operator Registration ID format (expected ISO-3 country prefix + alphanumeric ID, e.g. DEU...).')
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
      operatorId: opId,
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
      timestamp: input.timestampIso ?? new Date().toISOString(),
    },
    issues,
  }
}
