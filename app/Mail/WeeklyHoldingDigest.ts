import type { ExpiryWarning } from '../Support/security/insurance'
import type { SiteLocale } from '../Support/translations'
import { template } from '@stacksjs/email'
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

export async function composeWeeklyHoldingDigest(input: WeeklyDigestInput): Promise<{ subject: string, text: string, html: string }> {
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

  const { html } = await template('weekly-digest', {
    subject,
    variables: {
      lang: locale,
      farm,
      heading: fillPlaceholders(copy.heading, { date: formatDay(input.week, locale) }, locale),
      greeting,
      intro: copy.intro,
      rows,
      attention: copy.attention,
      warnings,
      waitingTitle: copy.waitingEnds,
      waiting,
      waitingNote: copy.waitingNote,
      button: links[0],
      links: links.slice(1),
    },
  })

  return { subject, text, html }
}
