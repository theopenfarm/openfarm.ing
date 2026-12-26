import { fill, i18n } from '../native/native-i18n'

export interface OpenFarmTone {
  label: string
  color: string
  softBg: string
}

/** A tone label in the device language, or the raw value in capitals when it has none. */
function toneLabel(labels: Record<string, string>, value: string): string {
  return labels[value] ?? value.replace(/_/g, ' ').toUpperCase()
}

export function detectionSeverityTone(raw: string): OpenFarmTone {
  const value = String(raw || 'medium').trim().toLowerCase()
  const label = (key: string) => toneLabel(i18n.native.tones.severity, key)
  if (value === 'critical' || value === 'block')
    return { label: label(value), color: '#dc2626', softBg: '#dc262624' }
  if (value === 'high')
    return { label: label('high'), color: '#e2571e', softBg: '#e2571e24' }
  if (value === 'medium' || value === 'advisory')
    return { label: label(value), color: '#d97706', softBg: '#d9770624' }
  if (value === 'ok')
    return { label: label('ok'), color: '#4a6b3f', softBg: '#4a6b3f28' }
  return { label: label('low'), color: '#4a6b3f', softBg: '#4a6b3f24' }
}

export function farmStatusTone(raw: string): OpenFarmTone {
  const value = String(raw || 'open').trim().toLowerCase()
  const label = toneLabel(i18n.native.tones.status, value)
  if (value === 'active' || value === 'complete' || value === 'completed' || value === 'treated' || value === 'airworthy' || value === 'online' || value === 'all_clear')
    return { label, color: '#4a6b3f', softBg: '#4a6b3f28' }
  if (value === 'open' || value === 'scheduled' || value === 'requested' || value === 'authorised' || value === 'authorized' || value === 'planned' || value === 'flying' || value === 'advisories_present')
    return { label, color: '#f0762f', softBg: '#f0762f26' }
  if (value === 'grounded' || value === 'aborted' || value === 'alert' || value === 'critical' || value === 'failed' || value === 'safety_blocks_active')
    return { label, color: '#dc2626', softBg: '#dc262624' }
  if (value === 'paused' || value === 'dismissed' || value === 'cancelled' || value === 'off')
    return { label, color: '#71717a', softBg: '#71717a24' }
  return { label: value ? label : i18n.native.tones.status.ready, color: '#4a6b3f', softBg: '#4a6b3f24' }
}

export function securityModeLabel(mode: string): string {
  const value = String(mode || 'working_day').trim().toLowerCase()
  const labels: Record<string, string> = i18n.native.tones.securityMode
  return labels[value] ?? value.replace(/_/g, ' ').replace(/\b\w/g, ch => ch.toUpperCase())
}

export function securityModeTone(mode: string): OpenFarmTone {
  const value = String(mode || 'working_day').trim().toLowerCase()
  if (value === 'night_armed' || value === 'away_holiday')
    return { label: securityModeLabel(value).toUpperCase(), color: '#dc2626', softBg: '#dc262624' }
  if (value === 'lambing_calving')
    return { label: securityModeLabel(value).toUpperCase(), color: '#d97706', softBg: '#d9770624' }
  return { label: securityModeLabel(value).toUpperCase(), color: '#4a6b3f', softBg: '#4a6b3f28' }
}

export function airworthinessTone(dispatchPermitted: boolean | string): OpenFarmTone {
  const ok = dispatchPermitted === true || String(dispatchPermitted).toLowerCase() === 'true' || String(dispatchPermitted).toLowerCase() === 'airworthy'
  return ok
    ? { label: i18n.native.tones.airworthy, color: '#4a6b3f', softBg: '#4a6b3f28' }
    : { label: i18n.native.tones.grounded, color: '#dc2626', softBg: '#dc262624' }
}

export function formatConfidencePct(confidence?: number | null): string {
  if (typeof confidence !== 'number' || !Number.isFinite(confidence) || confidence <= 0)
    return i18n.native.tones.notRecorded
  const pct = confidence <= 1 ? Math.round(confidence * 100) : Math.round(confidence)
  return fill(i18n.native.tones.percent, { value: Math.max(1, Math.min(100, pct)) })
}

/** A name in the device language, or the raw value with spaces for underscores when it has none. */
function nameFrom(names: Record<string, string>, raw: unknown): string {
  const value = String(raw ?? '').trim()
  return names[value.toLowerCase()] ?? value.replace(/_/g, ' ')
}

/** What a detection found (`weed`, `disease`), as the device language names it. */
export function detectionKindLabel(kind: unknown): string {
  return nameFrom(i18n.native.tones.detectionKind, kind)
}

/** A detection's state (`open`, `treated`, `dismissed`) in running text. */
export function detectionStatusLabel(status: unknown): string {
  return nameFrom(i18n.native.tones.detectionStatus, status)
}

/** What set off a perimeter incident (`fence_fault`), as the device language names it. */
export function threatKindLabel(kind: unknown): string {
  return nameFrom(i18n.native.tones.threatKind, kind)
}

/** What a flight was booked for (`field-mapping`), as the device language names it. */
export function flightPurposeLabel(purpose: unknown): string {
  return nameFrom(i18n.native.tones.flightPurpose, purpose).replace(/-/g, ' ')
}
