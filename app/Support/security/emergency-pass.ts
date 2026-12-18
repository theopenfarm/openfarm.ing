import { Buffer } from 'node:buffer'
import { createHmac, timingSafeEqual } from 'node:crypto'
import { env } from '@stacksjs/env'
import { canonicalJson } from './privacy'

/**
 * 1-Click First-Responder / Fire Brigade (`Feuerwehr`) & Emergency Vet Pass.
 *
 * Generates a 4-hour HMAC-signed capability link that suppresses perimeter
 * alarms at the designated entrance gate and displays critical site safety
 * information: GPS gate coordinates, water hydrant / cistern location,
 * `ADR`/`GHS` chemical-store hazard placards, and LiFePO4 dock electrical
 * isolation switch location.
 */

export interface EmergencyResponderPassClaims {
  v: 1
  scope: 'security:emergency_responder'
  farmId: number
  farmName: string
  responderKind: 'fire_brigade' | 'emergency_vet' | 'police'
  gateLabel: string
  gateLat: number
  gateLon: number
  waterSourceNote: string
  chemicalHazardNote: string
  dockBatteryIsolationNote: string
  issuedAt: number
  expiresAt: number
}

function emergencySecret(): string {
  const configured = String(env.APP_KEY ?? process.env.APP_KEY ?? '').trim()
  const isProd = process.env.APP_ENV === 'production' || process.env.NODE_ENV === 'production'
  if (configured.length < 16) {
    if (isProd)
      throw new Error('APP_KEY (>= 16 chars) is required in production to sign emergency responder passes.')
    return createHmac('sha256', 'openfarming-dev-emergency-pass-secret').update('emergency_pass:v1').digest('hex')
  }
  return createHmac('sha256', configured).update('openfarming:emergency_pass:v1').digest('hex')
}

export function createEmergencyResponderPass(input: {
  baseUrl: string
  farmId: number
  farmName: string
  responderKind: EmergencyResponderPassClaims['responderKind']
  gateLabel: string
  gateLat: number
  gateLon: number
  waterSourceNote?: string
  chemicalHazardNote?: string
  dockBatteryIsolationNote?: string
  ttlSeconds?: number
  now?: Date
  secret?: string
}): { url: string, token: string, expiresAt: string, claims: EmergencyResponderPassClaims } {
  const now = input.now ?? new Date()
  const nowSec = Math.floor(now.getTime() / 1000)
  const ttl = Math.max(900, Math.min(12 * 3600, Math.floor(input.ttlSeconds ?? 4 * 3600)))

  const claims: EmergencyResponderPassClaims = {
    v: 1,
    scope: 'security:emergency_responder',
    farmId: input.farmId,
    farmName: input.farmName.slice(0, 140),
    responderKind: input.responderKind,
    gateLabel: input.gateLabel.slice(0, 120) || 'Main Yard Entrance',
    gateLat: input.gateLat,
    gateLon: input.gateLon,
    waterSourceNote: (input.waterSourceNote || 'Underground fire cistern 40m east of main barn (100 m3, Storz A coupling).').slice(0, 280),
    chemicalHazardNote: (input.chemicalHazardNote || 'Locked Pflanzenschutz store in North Shed Bay 2 (ADR Class 9 / GHS07/09).').slice(0, 280),
    dockBatteryIsolationNote: (input.dockBatteryIsolationNote || 'Red rotary DC isolator on exterior south wall of Edge Dock #1 (LiFePO4 48V / 5.1 kWh).').slice(0, 280),
    issuedAt: nowSec,
    expiresAt: nowSec + ttl,
  }

  const encoded = Buffer.from(canonicalJson(claims), 'utf8').toString('base64url')
  const sig = createHmac('sha256', input.secret ?? emergencySecret()).update(encoded, 'utf8').digest('base64url')
  const token = `${encoded}.${sig}`
  return {
    url: `${input.baseUrl.replace(/\/$/, '')}/api/security/emergency-pass/${token}`,
    token,
    expiresAt: new Date(claims.expiresAt * 1000).toISOString(),
    claims,
  }
}

export function verifyEmergencyResponderPass(
  token: string,
  options: { secret?: string, now?: Date } = {},
): { valid: boolean, reason?: string, claims?: EmergencyResponderPassClaims } {
  const dot = token.indexOf('.')
  if (!token || dot <= 0 || dot !== token.lastIndexOf('.'))
    return { valid: false, reason: 'Invalid emergency pass token format.' }

  const encoded = token.slice(0, dot)
  const sig = token.slice(dot + 1)
  const expected = createHmac('sha256', options.secret ?? emergencySecret()).update(encoded, 'utf8').digest('base64url')
  const a = Buffer.from(sig, 'utf8')
  const b = Buffer.from(expected, 'utf8')
  if (a.length !== b.length || !timingSafeEqual(a, b))
    return { valid: false, reason: 'Emergency pass signature invalid.' }

  let parsed: EmergencyResponderPassClaims
  try {
    parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as EmergencyResponderPassClaims
  }
  catch {
    return { valid: false, reason: 'Corrupted emergency pass payload.' }
  }

  if (parsed.v !== 1 || parsed.scope !== 'security:emergency_responder')
    return { valid: false, reason: 'Unexpected emergency pass scope.' }

  const nowSec = Math.floor((options.now ?? new Date()).getTime() / 1000)
  if (nowSec > parsed.expiresAt)
    return { valid: false, reason: 'Emergency responder pass has expired.' }

  return { valid: true, claims: parsed }
}
