import type { SiteLocale } from '../Support/translations'
import { escapeMarkup } from '../Support/markup'
import { fillPlaceholders, formatDateTime, translationsFor } from '../Support/translations'

/** What an alert email says. Each kind carries only the facts its text prints. */
export type AlertFacts = { occurredAt: string } & (
  | { kind: 'incident', incidentId: number, threatKind: string, severity: string, zone: string }
  | { kind: 'duress' }
  | { kind: 'halt', stoppedMoves: number, cancelledFlights: number }
  | { kind: 'lone_worker', worker: string, task: string, place: string, dueAt: string }
  | { kind: 'move_aborted', moveId: number, underWay: boolean }
  | { kind: 'move_overdue', moveId: number, startedAt: string }
  | { kind: 'sensors_offline', sensors: string[] }
)

export type AlertRecipient = 'owner' | 'deputy'

export interface SecurityAlertEmailInput {
  facts: AlertFacts
  farmName: string
  recipient: AlertRecipient
  locale: SiteLocale
  /** The console page the alert is answered on, or null when there is none to point to. */
  consoleUrl: string | null
}

/** One line of a header or sentence: no line breaks to split it, no dash separators. */
function plain(value: string): string {
  // eslint-disable-next-line no-control-regex
  return value.replace(/[\u2014\u2013]/g, '-').replace(/[\r\n\u0000-\u001F\u007F]+/g, ' ').trim()
}

function label(labels: Record<string, string>, code: string): string {
  return labels[code] ?? code.replace(/_/g, ' ')
}

/** The alert's title, its sentences and its table, in the recipient's language. */
function content(facts: AlertFacts, locale: SiteLocale): { title: string, body: string, rows: Array<[string, string]> } {
  const { securityAlertEmail: copy, enums } = translationsFor(locale)
  const fill = (text: string, values: Record<string, string | number>) => fillPlaceholders(text, values, locale)
  const at = (iso: string) => formatDateTime(iso, locale)
  switch (facts.kind) {
    case 'incident':
      return {
        title: label(enums.threatKind, facts.threatKind),
        body: copy.bodyIncident,
        rows: [
          [copy.rowSeverity, label(enums.incidentSeverity, facts.severity)],
          [copy.rowZone, plain(facts.zone)],
          [copy.rowIncident, `#${facts.incidentId}`],
        ],
      }
    case 'duress':
      return { title: copy.titleDuress, body: copy.bodyDuress, rows: [] }
    case 'halt':
      return { title: copy.titleHalt, body: fill(copy.bodyHalt, { moves: facts.stoppedMoves, flights: facts.cancelledFlights }), rows: [] }
    case 'lone_worker':
      return {
        title: copy.titleLoneWorker,
        body: copy.bodyLoneWorker,
        rows: [
          [copy.rowWorker, plain(facts.worker)],
          [copy.rowTask, label(enums.soloTask, facts.task)],
          [copy.rowPlace, plain(facts.place)],
          [copy.rowDue, at(facts.dueAt)],
        ],
      }
    case 'move_aborted':
      return { title: copy.titleMoveAborted, body: facts.underWay ? copy.bodyMoveAbortedUnderWay : copy.bodyMoveAborted, rows: [[copy.rowMove, `#${facts.moveId}`]] }
    case 'move_overdue':
      return { title: copy.titleMoveOverdue, body: copy.bodyMoveOverdue, rows: [[copy.rowMove, `#${facts.moveId}`], [copy.rowStarted, at(facts.startedAt)]] }
    case 'sensors_offline':
      return { title: copy.titleSensorsOffline, body: copy.bodySensorsOffline, rows: [[copy.rowSensors, plain(facts.sensors.join(', '))]] }
  }
}

export function composeSecurityAlertEmail(input: SecurityAlertEmailInput): { subject: string, text: string, html: string } {
  const { locale } = input
  const copy = translationsFor(locale).securityAlertEmail
  const farm = plain(input.farmName)
  const { title, body, rows } = content(input.facts, locale)
  const subject = fillPlaceholders(copy.subject, { title, farm }, locale)
  // A coercion alarm goes out at once; every other alert reaches the deputy
  // because nobody answered it.
  const lead = input.recipient === 'deputy' && input.facts.kind !== 'duress' ? copy.deputyLead : ''
  const reason = fillPlaceholders(input.recipient === 'deputy' ? copy.reasonDeputy : copy.reasonOwner, { farm }, locale)
  const table: Array<[string, string]> = [[copy.rowTime, formatDateTime(input.facts.occurredAt, locale)], ...rows]

  const text = [
    subject,
    '',
    ...(lead ? [lead, ''] : []),
    body,
    '',
    ...table.map(([name, value]) => `${name}: ${value}`),
    ...(input.consoleUrl ? ['', `${copy.openConsole}: ${input.consoleUrl}`] : []),
    '',
    reason,
  ].join('\n')

  const html = [
    `<div lang="${locale}" style="font-family:system-ui,-apple-system,sans-serif;max-width:620px;margin:0 auto;color:#10160d;">`,
    `<p style="background:#991b1b;color:#ffffff;padding:8px 12px;border-radius:6px;font-weight:700;margin:0 0 12px;">${escapeMarkup(subject)}</p>`,
    ...(lead ? [`<p style="margin:0 0 12px;font-weight:600;">${escapeMarkup(lead)}</p>`] : []),
    `<p style="margin:0 0 12px;">${escapeMarkup(body)}</p>`,
    '<table style="border-collapse:collapse;margin:0 0 14px;">',
    ...table.map(([name, value]) => `<tr><td style="padding:3px 14px 3px 0;color:#4c5745;">${escapeMarkup(name)}</td><td style="padding:3px 0;">${escapeMarkup(value)}</td></tr>`),
    '</table>',
    ...(input.consoleUrl ? [`<p><a href="${escapeMarkup(input.consoleUrl)}" style="display:inline-block;padding:10px 14px;background:#b34614;color:#ffffff;text-decoration:none;border-radius:6px;font-weight:600;">${escapeMarkup(copy.openConsole)}</a></p>`] : []),
    `<p style="margin:14px 0 0;font-size:13px;color:#4c5745;">${escapeMarkup(reason)}</p>`,
    '</div>',
  ].join('')

  return { subject, text, html }
}
