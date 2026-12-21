/**
 * Small browser-side DOM helpers shared by authenticated console views so
 * `.stx` `<script client>` blocks never touch `document` or `window` directly.
 */

export function readSecurityStreamFarmId(): string {
  if (typeof document === 'undefined')
    return ''
  const host = document.querySelector<HTMLElement>('[data-security-stream-farm]')
  return String(host?.dataset.securityStreamFarm ?? '').trim()
}

export function confirmFormSubmission(form: HTMLFormElement | null): boolean {
  if (!form)
    return false
  const message = String(form.dataset.confirm ?? '').trim()
  if (!message)
    return true
  if (typeof globalThis.confirm !== 'function')
    return true
  return globalThis.confirm(message)
}

export interface LiveEventLabels {
  /** By stream event name, such as `incident.created`. */
  events: Readonly<Record<string, string>>
  threats: Readonly<Record<string, string>>
  severities: Readonly<Record<string, string>>
  modes: Readonly<Record<string, string>>
  /** For an event this page has no label for. */
  fallback: string
}

/**
 * One readable line for a live security event: what happened, and for an
 * incident its threat, severity and zone, all in the page's language. The
 * raw event body never reaches the page.
 */
export function describeLiveEvent(type: string, raw: string, labels: LiveEventLabels): string {
  let data: Record<string, unknown> = {}
  try {
    const parsed = JSON.parse(raw)
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed))
      data = parsed as Record<string, unknown>
  }
  catch {}
  const title = labels.events[type] ?? labels.fallback
  const parts: string[] = []
  if (type === 'security.mode_changed') {
    const mode = labels.modes[String(data.security_mode ?? '')]
    if (mode)
      parts.push(mode)
  }
  else if (type.startsWith('incident.')) {
    const threat = labels.threats[String(data.threat_kind ?? '')]
    const severity = labels.severities[String(data.severity ?? '')]
    const zone = typeof data.zone_label === 'string' ? data.zone_label.trim().slice(0, 80) : ''
    for (const part of [threat, severity, zone]) {
      if (part)
        parts.push(part)
    }
  }
  return parts.length > 0 ? `${title}: ${parts.join(' · ')}` : title
}
