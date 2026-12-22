export interface OpenFarmTone {
  label: string
  color: string
  softBg: string
}

export function detectionSeverityTone(raw: string): OpenFarmTone {
  const value = String(raw || 'medium').trim().toLowerCase()
  if (value === 'critical' || value === 'block')
    return { label: value === 'block' ? 'BLOCK' : 'CRITICAL', color: '#dc2626', softBg: '#dc262624' }
  if (value === 'high')
    return { label: 'HIGH', color: '#e2571e', softBg: '#e2571e24' }
  if (value === 'medium' || value === 'advisory')
    return { label: value === 'advisory' ? 'ADVISORY' : 'MEDIUM', color: '#d97706', softBg: '#d9770624' }
  if (value === 'ok')
    return { label: 'CLEAR', color: '#4a6b3f', softBg: '#4a6b3f28' }
  return { label: 'LOW', color: '#4a6b3f', softBg: '#4a6b3f24' }
}

export function farmStatusTone(raw: string): OpenFarmTone {
  const value = String(raw || 'open').trim().toLowerCase()
  if (value === 'active' || value === 'complete' || value === 'completed' || value === 'treated' || value === 'airworthy' || value === 'online' || value === 'all_clear')
    return { label: value === 'all_clear' ? 'ALL CLEAR' : value.toUpperCase(), color: '#4a6b3f', softBg: '#4a6b3f28' }
  if (value === 'open' || value === 'scheduled' || value === 'requested' || value === 'authorised' || value === 'authorized' || value === 'planned' || value === 'flying' || value === 'advisories_present')
    return { label: value === 'advisories_present' ? 'ADVISORIES' : value.toUpperCase(), color: '#f0762f', softBg: '#f0762f26' }
  if (value === 'grounded' || value === 'aborted' || value === 'alert' || value === 'critical' || value === 'failed' || value === 'safety_blocks_active')
    return { label: value === 'safety_blocks_active' ? 'SAFETY BLOCK' : value.toUpperCase(), color: '#dc2626', softBg: '#dc262624' }
  if (value === 'paused' || value === 'dismissed' || value === 'cancelled' || value === 'off')
    return { label: value.toUpperCase(), color: '#71717a', softBg: '#71717a24' }
  return { label: value.replace(/_/g, ' ').toUpperCase() || 'READY', color: '#4a6b3f', softBg: '#4a6b3f24' }
}

export function securityModeLabel(mode: string): string {
  const value = String(mode || 'working_day').trim().toLowerCase()
  if (value === 'night_armed')
    return 'Night Armed'
  if (value === 'lambing_calving')
    return 'Lambing Quiet'
  if (value === 'away_holiday')
    return 'Away Holiday'
  if (value === 'working_day')
    return 'Working Day'
  return value.replace(/_/g, ' ').replace(/\b\w/g, ch => ch.toUpperCase())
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
    ? { label: 'AIRWORTHY', color: '#4a6b3f', softBg: '#4a6b3f28' }
    : { label: 'GROUNDED', color: '#dc2626', softBg: '#dc262624' }
}

export function formatConfidencePct(confidence?: number | null): string {
  if (typeof confidence !== 'number' || !Number.isFinite(confidence) || confidence <= 0)
    return 'Not recorded'
  const pct = confidence <= 1 ? Math.round(confidence * 100) : Math.round(confidence)
  return `${Math.max(1, Math.min(100, pct))}%`
}
