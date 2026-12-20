/**
 * The note the team gets when a farmer books a visit from the site.
 *
 * Every value here was typed by a visitor, so all of it is escaped for the
 * HTML part and kept to one line in the subject.
 */

export interface VisitBookingNoticeInput {
  name: string
  email: string
  farmName?: string
  segment?: string
  hectares?: number | null
  message?: string
  source?: string
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function oneLine(value: string, max: number): string {
  return value.replace(/[\r\n\t]+/g, ' ').replace(/[\u2014\u2013]/g, '-').trim().slice(0, max)
}

export function composeVisitBookingNotice(input: VisitBookingNoticeInput): { subject: string, text: string, html: string } {
  const who = oneLine(input.name, 80)
  const farm = oneLine(input.farmName ?? '', 120)
  const subject = `Visit booked: ${who}${farm ? ` (${farm})` : ''}`
  const rows: Array<[string, string]> = [
    ['Name', who],
    ['Email', oneLine(input.email, 254)],
    ...(farm ? [['Farm', farm] as [string, string]] : []),
    ...(input.segment ? [['Segment', oneLine(input.segment, 80)] as [string, string]] : []),
    ...(input.hectares != null ? [['Hectares', String(input.hectares)] as [string, string]] : []),
    ...(input.source ? [['Booked from', oneLine(input.source, 160)] as [string, string]] : []),
  ]
  const message = (input.message ?? '').replace(/[\u2014\u2013]/g, '-').trim()

  const text = [
    subject,
    '',
    ...rows.map(([label, value]) => `${label}: ${value}`),
    ...(message ? ['', message] : []),
    '',
    'Reply to this email to answer the farmer directly.',
  ].join('\n')

  const html = [
    '<div style="font-family:system-ui,-apple-system,sans-serif;max-width:620px;margin:0 auto;color:#10160d;">',
    `<p style="font-weight:700;margin:0 0 12px;">${escapeHtml(subject)}</p>`,
    '<table role="presentation" style="border-collapse:collapse;margin:0 0 14px;">',
    ...rows.map(([label, value]) => `<tr><td style="padding:2px 12px 2px 0;color:#4b5543;">${escapeHtml(label)}</td><td style="padding:2px 0;">${escapeHtml(value)}</td></tr>`),
    '</table>',
    ...(message ? [`<p style="margin:0 0 14px;white-space:pre-wrap;">${escapeHtml(message)}</p>`] : []),
    '<p style="margin:0;color:#4b5543;">Reply to this email to answer the farmer directly.</p>',
    '</div>',
  ].join('')

  return { subject, text, html }
}
