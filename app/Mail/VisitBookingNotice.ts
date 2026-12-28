/**
 * The note the team gets when a farmer books a visit from the site.
 *
 * Every value here was typed by a visitor, so all of it is escaped by the
 * template and kept to one line in the subject.
 */

import { layOut } from './layout'

export interface VisitBookingNoticeInput {
  name: string
  email: string
  farmName?: string
  segment?: string
  hectares?: number | null
  message?: string
  source?: string
}

function oneLine(value: string, max: number): string {
  return value.replace(/[\r\n\t]+/g, ' ').replace(/[\u2014\u2013]/g, '-').trim().slice(0, max)
}

const REPLY_NOTE = 'Reply to this email to answer the farmer directly.'

export async function composeVisitBookingNotice(input: VisitBookingNoticeInput): Promise<{ subject: string, text: string, html?: string }> {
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
    REPLY_NOTE,
  ].join('\n')

  const html = await layOut('details-notice', subject, { lang: 'en', heading: subject, quote: message, rows, footer: REPLY_NOTE })
  return { subject, text, html }
}
