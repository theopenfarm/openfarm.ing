import type { ExpiryWarning } from '../Support/security/insurance'
import type { SiteLocale } from '../Support/translations'
import { escapeMarkup } from '../Support/markup'
import { countText, fillPlaceholders, formatDateTime, formatDay, formatNumber, translationsFor } from '../Support/translations'

/**
 * The Monday summary of one holding, in its owner's language. It carries only
 * what the week and the console recorded: no modelled savings, whose rates and
 * prices would not be the farm's own.
 */
export interface WeeklyDigestInput {
  locale: SiteLocale
  recipientName: string
  farmName: string
  /** The day the digest is for, as an ISO date. */
  week: string
  flightsCompleted: number
  /** Findings of those flights nobody has closed yet. */
  openDetections: number
  securityMode: string
  openSecurityIncidents: number
  expiryWarnings: readonly ExpiryWarning[]
  /** Waiting periods that end in the coming week, already in the reader's language. */
  waitingPeriods: readonly { summary: string, startsAt: string }[]
  dashboardUrl: string
  accountUrl: string
  unsubscribeUrl: string
}

/** Whether there is anything to say; a digest without news is not sent. */
export function digestHasNews(input: Pick<WeeklyDigestInput, 'flightsCompleted' | 'openDetections' | 'openSecurityIncidents' | 'expiryWarnings' | 'waitingPeriods'>): boolean {
  return input.flightsCompleted > 0 || input.openDetections > 0 || input.openSecurityIncidents > 0 || input.expiryWarnings.length > 0 || input.waitingPeriods.length > 0
}

function plainLine(value: string): string {
  // eslint-disable-next-line no-control-regex
  return String(value ?? '').replace(/[\u2014\u2013]/g, '-').replace(/[\r\n\u0000-\u001F\u007F]+/g, ' ').trim()
}

function safeUrl(rawUrl: string): string {
  try {
    const parsed = new URL(String(rawUrl ?? '').trim())
    const local = ['localhost', '127.0.0.1'].includes(parsed.hostname.toLowerCase())
    if (parsed.protocol === 'https:' || (parsed.protocol === 'http:' && local))
      return parsed.toString()
  }
  catch {
    // Not an address: the dashboard link below is used instead.
  }
  return 'https://openfarm.ing/dashboard'
}

function warningText(warning: ExpiryWarning, locale: SiteLocale): string {
  const copy = translationsFor(locale).weeklyDigestEmail
  const sensor = plainLine(warning.sensor ?? '')
  if (warning.kind === 'sensor_battery')
    return fillPlaceholders(copy.sensorBattery, { sensor, percent: formatNumber(warning.batteryPercent ?? 0, locale) }, locale)
  if (warning.kind === 'sensor_offline')
    return fillPlaceholders(copy.sensorSilent, { sensor }, locale)
  return (warning.daysLeft ?? 0) <= 0
    ? copy.permitExpired
    : countText(warning.daysLeft!, copy.permitExpiresOne, copy.permitExpiresOther)
}

export function composeWeeklyHoldingDigest(input: WeeklyDigestInput): { subject: string, text: string, html: string } {
  const { locale } = input
  const strings = translationsFor(locale)
  const copy = strings.weeklyDigestEmail
  const farm = plainLine(input.farmName)
  const recipient = plainLine(input.recipientName)
  const subject = fillPlaceholders(copy.subject, { farm, date: formatDay(input.week, locale) }, locale)
  const greeting = recipient ? fillPlaceholders(copy.greeting, { name: recipient }, locale) : copy.greetingNoName
  const mode = (strings.enums.securityMode as Record<string, string>)[input.securityMode] ?? input.securityMode
  const rows: [string, string][] = [
    [copy.flightsCompleted, formatNumber(input.flightsCompleted, locale)],
    [copy.openDetections, formatNumber(input.openDetections, locale)],
    [copy.openIncidents, formatNumber(input.openSecurityIncidents, locale)],
    [copy.securityMode, mode],
  ]
  const warnings = input.expiryWarnings.map(warning => warningText(warning, locale))
  const waiting = input.waitingPeriods.map(period => `${plainLine(period.summary)} (${formatDateTime(period.startsAt, locale)})`)
  const links: [string, string][] = [
    [copy.openConsole, safeUrl(input.dashboardUrl)],
    [copy.changeChoice, safeUrl(input.accountUrl)],
    [copy.unsubscribe, safeUrl(input.unsubscribeUrl)],
  ]

  const text = [
    subject,
    '',
    greeting,
    copy.intro,
    '',
    ...rows.map(([label, value]) => `- ${label}: ${value}`),
    ...(warnings.length > 0 ? ['', copy.attention, ...warnings.map(warning => `- ${warning}`)] : []),
    ...(waiting.length > 0 ? ['', copy.waitingEnds, ...waiting.map(line => `- ${line}`), copy.waitingNote] : []),
    '',
    ...links.map(([label, url]) => `${label}: ${url}`),
  ].join('\n')

  const cell = 'padding:6px 8px;border-bottom:1px solid #e4e9db;'
  const link = ([label, url]: [string, string], style: string) => `<a href="${escapeMarkup(url)}" style="${style}">${escapeMarkup(label)}</a>`
  const html = [
    `<div lang="${locale}" style="font-family:system-ui,-apple-system,sans-serif;max-width:620px;margin:0 auto;color:#10160d;">`,
    `<h1 style="font-size:20px;margin:0 0 8px;">${escapeMarkup(subject)}</h1>`,
    `<p style="color:#4c5745;">${escapeMarkup(greeting)} ${escapeMarkup(copy.intro)}</p>`,
    '<table style="width:100%;border-collapse:collapse;margin:14px 0;">',
    ...rows.map(([label, value]) => `<tr><td style="${cell}"><strong>${escapeMarkup(label)}</strong></td><td style="${cell}">${escapeMarkup(value)}</td></tr>`),
    '</table>',
    warnings.length > 0
      ? `<h2 style="font-size:15px;">${escapeMarkup(copy.attention)}</h2><ul>${warnings.map(warning => `<li>${escapeMarkup(warning)}</li>`).join('')}</ul>`
      : '',
    waiting.length > 0
      ? `<h2 style="font-size:15px;">${escapeMarkup(copy.waitingEnds)}</h2><ul>${waiting.map(line => `<li>${escapeMarkup(line)}</li>`).join('')}</ul><p style="font-size:13px;color:#4c5745;">${escapeMarkup(copy.waitingNote)}</p>`
      : '',
    `<p style="margin-top:16px;">${link(links[0]!, 'color:#b34614;font-weight:600;')}</p>`,
    `<p style="margin-top:24px;font-size:12px;color:#525d4a;">${links.slice(1).map(entry => link(entry, 'color:#525d4a;')).join(' &middot; ')}</p>`,
    '</div>',
  ].join('')

  return { subject, text, html }
}
