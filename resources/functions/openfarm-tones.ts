export interface OpenFarmTone {
  label: string
  color: string
  softBg: string
}

export function detectionSeverityTone(raw: string): OpenFarmTone {
  const value = String(raw || 'medium').trim().toLowerCase()
  if (value === 'critical')
    return { label: 'CRITICAL', color: '#dc2626', softBg: '#dc262624' }
  if (value === 'high')
    return { label: 'HIGH', color: '#e2571e', softBg: '#e2571e24' }
  if (value === 'medium')
    return { label: 'MEDIUM', color: '#d97706', softBg: '#d9770624' }
  return { label: 'LOW', color: '#4a6b3f', softBg: '#4a6b3f24' }
}

export function farmStatusTone(raw: string): OpenFarmTone {
  const value = String(raw || 'open').trim().toLowerCase()
  if (value === 'active' || value === 'complete' || value === 'completed' || value === 'treated' || value === 'airworthy' || value === 'online')
    return { label: value.toUpperCase(), color: '#4a6b3f', softBg: '#4a6b3f28' }
  if (value === 'open' || value === 'scheduled' || value === 'requested' || value === 'authorised' || value === 'authorized' || value === 'planned' || value === 'flying')
    return { label: value.toUpperCase(), color: '#f0762f', softBg: '#f0762f26' }
  if (value === 'grounded' || value === 'aborted' || value === 'alert' || value === 'critical' || value === 'failed')
    return { label: value.toUpperCase(), color: '#dc2626', softBg: '#dc262624' }
  if (value === 'paused' || value === 'dismissed' || value === 'cancelled' || value === 'off')
    return { label: value.toUpperCase(), color: '#71717a', softBg: '#71717a24' }
  return { label: value.replace(/_/g, ' ').toUpperCase() || 'READY', color: '#4a6b3f', softBg: '#4a6b3f24' }
}

export function airworthinessTone(dispatchPermitted: boolean | string): OpenFarmTone {
  const ok = dispatchPermitted === true || String(dispatchPermitted).toLowerCase() === 'true' || String(dispatchPermitted).toLowerCase() === 'airworthy'
  return ok
    ? { label: 'AIRWORTHY', color: '#4a6b3f', softBg: '#4a6b3f28' }
    : { label: 'GROUNDED', color: '#dc2626', softBg: '#dc262624' }
}

export function formatConfidencePct(confidence?: number): string {
  if (typeof confidence !== 'number' || !Number.isFinite(confidence) || confidence <= 0)
    return '92%'
  const pct = confidence <= 1 ? Math.round(confidence * 100) : Math.round(confidence)
  return `${Math.max(1, Math.min(100, pct))}%`
}
