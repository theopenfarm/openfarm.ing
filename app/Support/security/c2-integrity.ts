import { generateKeyPairSync } from 'node:crypto'

/**
 * Command-and-Control (C2) checks on reported telemetry: dual-plane geofence
 * verification, RF spectrum watchdog, and FTS heartbeat.
 */

export function generateC2KeyPair(): { publicKeyPem: string, privateKeyPem: string } {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519')
  return {
    publicKeyPem: publicKey.export({ type: 'spki', format: 'pem' }).toString(),
    privateKeyPem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
  }
}

/**
 * Dual-plane geofence lock: verifies both the flight-controller NVRAM polygon
 * digest AND the companion-computer polygon digest match the holding's signed
 * registered `PerimeterZone` digest before arming.
 */
export function verifyDualPlaneGeofence(input: {
  registeredZoneDigestSha256: string
  flightControllerDigestSha256: string
  companionDigestSha256: string
}): { valid: boolean, reasons: string[] } {
  const reasons: string[] = []
  if (!input.registeredZoneDigestSha256 || input.registeredZoneDigestSha256.length !== 64)
    reasons.push('Registered property-line zone digest is missing or invalid.')
  if (input.flightControllerDigestSha256 !== input.registeredZoneDigestSha256)
    reasons.push('Flight controller hardware geofence digest does not match holding boundary.')
  if (input.companionDigestSha256 !== input.registeredZoneDigestSha256)
    reasons.push('Companion computer geofence digest does not match holding boundary.')
  return { valid: reasons.length === 0, reasons }
}

export interface RfLinkHealthInput {
  wireguardPrimaryUp: boolean
  wireguardBackupSimUp: boolean
  outOfBandLorawanKillReady: boolean
  /** Current noise floor rise above site baseline (dB). */
  noiseFloorRiseDb: number
  /** Any MAVLink heartbeat received from an unregistered system ID. */
  unexpectedGcsSystemIds?: number[]
  /** Milliseconds since last signed heartbeat from companion computer to flight controller. */
  companionHeartbeatAgeMs: number
}

export interface RfLinkHealthVerdict {
  flightPermitted: boolean
  triggerFtsReturn: boolean
  jammingSuspected: boolean
  rogueGcsDetected: boolean
  reasons: string[]
}

export function assessRfLinkHealth(input: RfLinkHealthInput): RfLinkHealthVerdict {
  const reasons: string[] = []
  let jammingSuspected = false
  let rogueGcsDetected = false
  let triggerFtsReturn = false

  if (!input.wireguardPrimaryUp && !input.wireguardBackupSimUp)
    reasons.push('Both primary and backup SIM WireGuard mTLS C2 tunnels are down.')
  if (!input.outOfBandLorawanKillReady)
    reasons.push('Out-of-band LoRaWAN hardware emergency recall/kill link is unavailable.')
  if (input.noiseFloorRiseDb >= 15) {
    jammingSuspected = true
    reasons.push(`RF noise floor spiked +${input.noiseFloorRiseDb.toFixed(1)} dB above baseline (possible jamming).`)
  }
  if (input.unexpectedGcsSystemIds && input.unexpectedGcsSystemIds.length > 0) {
    rogueGcsDetected = true
    reasons.push(`Unauthorized MAVLink GCS heartbeat(s) detected from system ID(s): ${input.unexpectedGcsSystemIds.join(', ')}.`)
  }
  if (input.companionHeartbeatAgeMs > 2000) {
    triggerFtsReturn = true
    reasons.push(`Companion computer heartbeat lost for ${input.companionHeartbeatAgeMs} ms (> 2000 ms FTS watchdog); revoking offboard control and executing RTL.`)
  }

  const flightPermitted = (input.wireguardPrimaryUp || input.wireguardBackupSimUp)
    && input.outOfBandLorawanKillReady
    && !jammingSuspected
    && !rogueGcsDetected
    && !triggerFtsReturn

  return {
    flightPermitted,
    triggerFtsReturn,
    jammingSuspected,
    rogueGcsDetected,
    reasons,
  }
}
