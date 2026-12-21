/**
 * High-Priority Tier-3 Security & Emergency Fleet Halt Alert Email Composer.
 */

import { escapeMarkup } from '../Support/markup'

export interface SecurityAlertEmailInput {
  farmName: string
  eventKind: 'tier3_incident' | 'emergency_halt' | 'duress_silent' | 'jamming_sabotage'
  severity: 'high' | 'critical'
  zoneLabel: string
  summary: string
  incidentId?: number | null
  occurredAt: string
  securityConsoleUrl: string
}

export function composeSecurityAlertEmail(input: SecurityAlertEmailInput): { subject: string, text: string, html: string } {
  const cleanFarm = input.farmName.replace(/[\u2014\u2013]/g, '-')
  const cleanSummary = input.summary.replace(/[\u2014\u2013]/g, '-')
  const subject = `[${input.severity.toUpperCase()}] Open Farming security alert: ${cleanFarm} (${input.zoneLabel})`

  const text = [
    subject,
    `Event: ${input.eventKind}`,
    `Zone: ${input.zoneLabel}`,
    `Occurred at: ${input.occurredAt}`,
    ...(input.incidentId ? [`Incident ID: #${input.incidentId}`] : []),
    '',
    cleanSummary,
    '',
    `Open Security Console: ${input.securityConsoleUrl}`,
  ].join('\n')

  const html = [
    '<div style="font-family:system-ui,-apple-system,sans-serif;max-width:620px;margin:0 auto;color:#10160d;">',
    `<p style="background:#991b1b;color:#ffffff;padding:8px 12px;border-radius:6px;font-weight:700;margin:0 0 12px;">${escapeMarkup(subject)}</p>`,
    `<p style="margin:0 0 8px;"><strong>Zone:</strong> ${escapeMarkup(input.zoneLabel)} · <strong>Time:</strong> ${escapeMarkup(input.occurredAt)}</p>`,
    `<p style="margin:0 0 14px;">${escapeMarkup(cleanSummary)}</p>`,
    `<p><a href="${escapeMarkup(input.securityConsoleUrl)}" style="display:inline-block;padding:10px 14px;background:#b34614;color:#ffffff;text-decoration:none;border-radius:6px;font-weight:600;">Open Security Console</a></p>`,
    '</div>',
  ].join('')

  return { subject, text, html }
}
