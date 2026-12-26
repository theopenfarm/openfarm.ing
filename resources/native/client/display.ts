/** Formatting, sorting and the few device features the screens share. */

import type { FarmFlight } from './holding'
import { FarmDetection } from './holding'
import { detectionKindLabel, detectionSeverityTone, detectionStatusLabel } from '../../functions/openfarm-tones'
import { openNativeSettingsWindow } from '../desktop-sync'
import { fill, formatNativeFixed, formatNativeNumber, i18n } from '../native-i18n'

export type DetectionSortMode = 'recent' | 'severity' | 'field'

/** Null until something was flown or found: an empty holding is unknown, not ready. */
export function computeReadinessScore(detections: FarmDetection[], flights: FarmFlight[]): number | null {
  if (detections.length === 0 && !flights.some(f => f.status === 'complete'))
    return null
  const open = detections.filter(d => d.status === 'open')
  const high = open.filter(d => d.severity === 'high' || d.severity === 'critical').length
  const med = open.filter(d => d.severity === 'medium').length
  const penalty = Math.min(60, high * 12 + med * 5 + Math.max(0, open.length - high - med) * 2)
  const bonus = flights.some(f => f.status === 'complete') ? 4 : 0
  return Math.max(20, Math.min(100, 100 - penalty + bonus))
}

export function formatCount(value: number): string {
  const n = Number(value) || 0
  if (n >= 1_000_000)
    return fill(i18n.native.client.countMillions, { value: formatNativeFixed(n / 1_000_000, 1) })
  if (n >= 1000)
    return fill(i18n.native.client.countThousands, { value: formatNativeFixed(n / 1000, 1) })
  return formatNativeNumber(Math.round(n), 0)
}

export function formatHectares(value: number): string {
  const n = Number(value) || 0
  return fill(i18n.native.client.hectares, { value: formatNativeNumber(n >= 10 ? Math.round(n) : n, 1) })
}

export function sortDetections(items: FarmDetection[], mode: DetectionSortMode): FarmDetection[] {
  const rank = (sev: string): number => {
    const s = sev.toLowerCase()
    if (s === 'critical' || s === 'high')
      return 3
    if (s === 'medium')
      return 2
    return 1
  }
  return [...items].sort((a, b) => {
    if (mode === 'severity')
      return rank(b.severity) - rank(a.severity) || b.id - a.id
    if (mode === 'field')
      return a.field.localeCompare(b.field) || b.id - a.id
    return b.id - a.id
  })
}

export function buildFieldDigestMarkdown(
  detections: FarmDetection[],
  meta: { farmName: string, hostUrl: string, filterLabel: string },
): string {
  const lines = [
    fill(i18n.native.client.digestTitle, { farm: meta.farmName, filter: meta.filterLabel }),
    fill(i18n.native.client.digestSource, { url: meta.hostUrl }),
    '',
  ]
  for (const d of detections.slice(0, 25)) {
    lines.push(fill(i18n.native.client.digestLine, {
      severity: detectionSeverityTone(d.severity).label,
      label: d.label,
      kind: detectionKindLabel(d.kind),
      field: d.field,
      status: detectionStatusLabel(d.status),
      foundOn: d.foundOn || i18n.native.client.digestRecent,
    }))
  }
  return lines.join('\n')
}

export function readEventText(ev: unknown): string {
  if (typeof ev === 'string')
    return ev
  if (ev && typeof ev === 'object') {
    const rec = ev as Record<string, any>
    if (typeof rec.value === 'string')
      return rec.value
    if (typeof rec.text === 'string')
      return rec.text
    if (typeof rec.target?.value === 'string')
      return rec.target.value
  }
  return ''
}

export function openExternalUrl(url: string): void {
  const target = String(url || '').trim()
  // eslint-disable-next-line no-control-regex
  if (!target || /[\u0000-\u001F\u007F]/.test(target))
    return
  try {
    const parsed = new URL(target)
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'mailto:')
      return
    if (parsed.protocol === 'https:' && (parsed.username || parsed.password))
      return
    const craft = (globalThis as Record<string, any>).craft
    if (typeof craft?.shell?.openExternal === 'function') {
      void craft.shell.openExternal(parsed.toString())
      return
    }
    if (typeof craft?.desktop?.openExternal === 'function') {
      void craft.desktop.openExternal(parsed.toString())
      return
    }
    if (typeof craft?.linking?.openURL === 'function') {
      void craft.linking.openURL(parsed.toString())
      return
    }
  }
  catch {}
}

export function triggerHaptic(kind: 'selection' | 'success' | 'error' = 'selection'): void {
  try {
    const haptics = (globalThis as Record<string, any>).craft?.haptics
    if (typeof haptics?.trigger === 'function')
      void haptics.trigger(kind)
    else if (typeof haptics?.impact === 'function')
      void haptics.impact(kind === 'error' ? 'heavy' : 'light')
  }
  catch {}
}

export function openOpenFarmSettings(pane?: string): boolean {
  return openNativeSettingsWindow('Open Farming', pane)
}
