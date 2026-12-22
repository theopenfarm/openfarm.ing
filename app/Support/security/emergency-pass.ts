import type { StoredCapability } from './capability-links'
import { createStoredCapability, listStoredCapabilities, resolveStoredCapability, revokeStoredCapability } from './capability-links'

/**
 * First-responder pass: a link a farmer hands the fire brigade, an emergency
 * vet or the police, showing the gate to use, who to call and what the farmer
 * recorded about water, the chemical store and battery isolation.
 *
 * It shows only what the farmer entered: a note left empty is shown as not
 * recorded, never filled with an example. The pass is stored, so the farmer
 * can end it early and erasing the holding removes it.
 */

export const NS_EMERGENCY_PASSES = 'security_emergency_passes'
export const EMERGENCY_PASS_MIN_SECONDS = 15 * 60
export const EMERGENCY_PASS_MAX_SECONDS = 12 * 3600
export const EMERGENCY_PASS_DEFAULT_SECONDS = 4 * 3600

export type EmergencyResponderKind = 'fire_brigade' | 'emergency_vet' | 'police'
export const EMERGENCY_RESPONDER_KINDS: readonly EmergencyResponderKind[] = ['fire_brigade', 'emergency_vet', 'police']

export interface EmergencyPassDetails {
  farmName: string
  responderKind: EmergencyResponderKind
  gateLabel: string
  gateLat: number
  gateLon: number
  contactName: string | null
  contactPhone: string | null
  waterSourceNote: string | null
  chemicalHazardNote: string | null
  dockBatteryIsolationNote: string | null
}

export interface EmergencyPassInput {
  farmId: number
  farmName: string
  responderKind: EmergencyResponderKind
  gateLabel: string
  gateLat: number
  gateLon: number
  contactName?: string | null
  contactPhone?: string | null
  waterSourceNote?: string | null
  chemicalHazardNote?: string | null
  dockBatteryIsolationNote?: string | null
  ttlSeconds?: number
  now?: Date
}

function note(value: string | null | undefined, max: number): string | null {
  const text = String(value ?? '').trim().slice(0, max)
  return text || null
}

/**
 * What a phone dials for a number as the farmer wrote it, or null when it is
 * not one. `+49 (0) 171` dials without the bracketed zero.
 */
export function dialledNumber(phone: string): string | null {
  const text = phone.trim()
  if (!/^\+?[\d ()./-]+$/.test(text))
    return null
  const digits = (text.startsWith('+') ? text.replace('(0)', '') : text).replace(/\D/g, '')
  return digits.length >= 6 && digits.length <= 15 ? `${text.startsWith('+') ? '+' : ''}${digits}` : null
}

/** Store a pass and answer its link. Refuses a pass with no gate to send people to, or a number nobody can call. */
export function createEmergencyResponderPass(baseUrl: string, input: EmergencyPassInput): { url: string, token: string, pass: StoredCapability<EmergencyPassDetails> } {
  if (!EMERGENCY_RESPONDER_KINDS.includes(input.responderKind))
    throw new RangeError('Unknown responder kind.')
  if (!Number.isFinite(input.gateLat) || Math.abs(input.gateLat) > 90 || !Number.isFinite(input.gateLon) || Math.abs(input.gateLon) > 180 || (input.gateLat === 0 && input.gateLon === 0))
    throw new RangeError('Gate coordinates are required.')
  const gateLabel = String(input.gateLabel ?? '').trim().slice(0, 120)
  if (!gateLabel)
    throw new RangeError('A gate name is required.')
  const contactPhone = note(input.contactPhone, 40)
  if (contactPhone && !dialledNumber(contactPhone))
    throw new RangeError('The contact phone number cannot be dialled.')
  const ttl = Math.max(EMERGENCY_PASS_MIN_SECONDS, Math.min(EMERGENCY_PASS_MAX_SECONDS, Math.floor(input.ttlSeconds ?? EMERGENCY_PASS_DEFAULT_SECONDS)))
  const details: EmergencyPassDetails = {
    farmName: String(input.farmName ?? '').slice(0, 140),
    responderKind: input.responderKind,
    gateLabel,
    gateLat: input.gateLat,
    gateLon: input.gateLon,
    contactName: note(input.contactName, 80),
    contactPhone,
    waterSourceNote: note(input.waterSourceNote, 280),
    chemicalHazardNote: note(input.chemicalHazardNote, 280),
    dockBatteryIsolationNote: note(input.dockBatteryIsolationNote, 280),
  }
  const { token, capability } = createStoredCapability(NS_EMERGENCY_PASSES, input.farmId, details, ttl, input.now)
  return { url: `${baseUrl.replace(/\/$/, '')}/emergency/${token}`, token, pass: capability }
}

export function verifyEmergencyResponderPass(token: string, now = new Date()): { valid: true, pass: StoredCapability<EmergencyPassDetails> } | { valid: false, reason: 'invalid' | 'expired' } {
  const resolved = resolveStoredCapability<EmergencyPassDetails>(NS_EMERGENCY_PASSES, token, now)
  return resolved.valid ? { valid: true, pass: resolved.capability } : resolved
}

export function listEmergencyResponderPasses(farmId: number, now = new Date()): StoredCapability<EmergencyPassDetails>[] {
  return listStoredCapabilities<EmergencyPassDetails>(NS_EMERGENCY_PASSES, farmId, now)
}

export function revokeEmergencyResponderPass(farmId: number, passId: string): boolean {
  return revokeStoredCapability(NS_EMERGENCY_PASSES, farmId, passId)
}
