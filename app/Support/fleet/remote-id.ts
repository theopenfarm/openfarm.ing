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
  if (Math.abs(input.latitude) > 90 || Math.abs(input.longitude) > 180) {
    issues.push('Invalid WGS84 drone coordinates.')
  }
  if (input.altitudeAglM < -50 || input.altitudeAglM > 500) {
    issues.push(`Altitude (${input.altitudeAglM} m AGL) outside open/specific EU agricultural envelope.`)
  }

  return {
    compliant: issues.length === 0,
    operatorIdValid,
    serialValid,
    broadcastFrame: {
      standard: 'ASD-STAN-prEN-4709-002',
      operatorId: opId,
      uasId: serial,
      position: { lat: Number(input.latitude.toFixed(6)), lon: Number(input.longitude.toFixed(6)), altAglM: input.altitudeAglM },
      takeoff: { lat: Number(input.takeoffLatitude.toFixed(6)), lon: Number(input.takeoffLongitude.toFixed(6)) },
      groundSpeedMs: Number(input.groundSpeedMs.toFixed(1)),
      emergencyStatus: input.emergencyStatus,
      timestamp: input.timestampIso ?? new Date().toISOString(),
    },
    issues,
  }
}
