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

/** Why a copy did not happen: the browser offers no clipboard here, or refused the write. */
export type CopyOutcome = 'copied' | 'unavailable' | 'failed'

/** Put text on the clipboard, where the browser allows it (a secure page, with permission). */
export async function copyText(text: string): Promise<CopyOutcome> {
  const clipboard = typeof navigator === 'undefined' ? undefined : navigator.clipboard
  if (!clipboard || typeof clipboard.writeText !== 'function')
    return 'unavailable'
  try {
    await clipboard.writeText(text)
    return 'copied'
  }
  catch {
    return 'failed'
  }
}

/** Load the page again, so it shows what the server now holds. */
export function reloadPage(): void {
  if (typeof location !== 'undefined')
    location.reload()
}

/** The holding a console page was opened for (`?farm=`), as the server marked it on the page; null when none. */
export function readPageFarmId(): number | null {
  if (typeof document === 'undefined')
    return null
  const host = document.querySelector<HTMLElement>('[data-page-farm]')
  const id = Number(String(host?.dataset.pageFarm ?? '').trim())
  return Number.isSafeInteger(id) && id > 0 ? id : null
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

/**
 * Fill a text box from a file the visitor picks: `<input type="file"
 * data-file-into="geometry">` reads into the field of that name in its form,
 * where it can still be checked before it is sent. Without JavaScript the
 * text can be pasted there instead. Returns how to let go of them.
 */
export function mountFilePickers(): () => void {
  const cleanups: (() => void)[] = []
  for (const picker of Array.from(document.querySelectorAll<HTMLInputElement>('input[type="file"][data-file-into]'))) {
    const read = async (): Promise<void> => {
      const target = picker.form?.elements.namedItem(picker.dataset.fileInto ?? '') as HTMLTextAreaElement | null
      const file = picker.files?.[0]
      if (target && file)
        target.value = await file.text()
    }
    picker.addEventListener('change', read)
    cleanups.push(() => picker.removeEventListener('change', read))
  }
  return () => cleanups.forEach(cleanup => cleanup())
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

/** What to tell someone whose request was refused, by the answer's status and problem code. */
export interface RefusalLabels {
  /** By the problem code the server names, where the reason itself matters. */
  codes?: Readonly<Record<string, string>>
  signedOut: string
  notAllowed: string
  invalid: string
  tooMany: string
  /** Carries `{status}`. */
  failed: string
}

/** Why a request was refused, in the page's language: the server's own message is English, for developers. */
export function describeRefusal(status: number, payload: unknown, labels: RefusalLabels): string {
  const code = payload && typeof payload === 'object' ? String((payload as { code?: unknown }).code ?? '') : ''
  if (labels.codes && Object.hasOwn(labels.codes, code))
    return labels.codes[code]!
  if (status === 401)
    return labels.signedOut
  if (status === 403)
    return labels.notAllowed
  if (status === 400 || status === 422)
    return labels.invalid
  if (status === 429)
    return labels.tooMany
  return labels.failed.replace('{status}', String(status))
}

/** A BCP 47 tag from the page's locale token (`en_GB` becomes `en-GB`). */
function languageTag(locale: string): string {
  return locale.replace('_', '-')
}

/** A quantity as the page's language writes it: a decimal comma in German and Dutch. */
export function formatQuantity(value: number | undefined, locale: string, maximumFractionDigits = 3): string {
  return value === undefined || !Number.isFinite(value) ? '' : new Intl.NumberFormat(languageTag(locale), { maximumFractionDigits }).format(value)
}

/** A length of time in minutes and seconds, as the page's language writes them ("12 min 5 s"). */
export function formatDurationSeconds(totalSeconds: number | undefined, locale: string): string {
  if (totalSeconds === undefined || !Number.isFinite(totalSeconds))
    return ''
  const rounded = Math.max(0, Math.round(totalSeconds))
  const minutes = Math.floor(rounded / 60), seconds = rounded % 60
  const unit = (value: number, name: 'minute' | 'second') => new Intl.NumberFormat(languageTag(locale), { style: 'unit', unit: name, unitDisplay: 'short' }).format(value)
  if (minutes === 0)
    return unit(seconds, 'second')
  return seconds === 0 ? unit(minutes, 'minute') : `${unit(minutes, 'minute')} ${unit(seconds, 'second')}`
}

/**
 * An instant as the page's language writes a date and time, on the
 * viewer's own clock (`en_GB` and `de-DE` both work as the locale). An
 * unreadable value comes back as it was.
 */
export function formatInstant(iso: string, locale: string): string {
  const ms = Date.parse(iso)
  if (!Number.isFinite(ms))
    return iso
  try {
    return new Intl.DateTimeFormat(locale.replace('_', '-'), { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(ms))
  }
  catch {
    return new Date(ms).toISOString()
  }
}
