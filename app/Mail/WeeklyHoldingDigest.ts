/**
 * Weekly Holding Executive Digest Email Composer (zero em-dashes, HTML-escaped).
 */

export interface WeeklyDigestInput {
  recipientName: string
  farmName: string
  weekLabel: string
  flightsCompleted: number
  openDetections: number
  herbicideSavedLitres: number
  inputCostSavedEur: number
  securityMode: string
  openSecurityIncidents: number
  expiryWarnings: readonly string[]
  dashboardUrl: string
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function cleanDashes(value: string): string {
  return value.replace(/[\u2014\u2013]/g, '-')
}

function sanitizeHeaderText(value: string): string {
  // eslint-disable-next-line no-control-regex
  return cleanDashes(String(value ?? '')).replace(/[\r\n\u0000-\u001F\u007F]+/g, ' ').trim()
}

function safeDashboardUrl(rawUrl: string): string {
  const fallback = 'https://openfarm.ing/dashboard'
  try {
    const parsed = new URL(String(rawUrl ?? '').trim())
    const host = parsed.hostname.toLowerCase()
    if (parsed.protocol === 'https:' || (parsed.protocol === 'http:' && (host === 'localhost' || host === '127.0.0.1')))
      return parsed.toString()
    return fallback
  }
  catch {
    return fallback
  }
}

export function composeWeeklyHoldingDigest(input: WeeklyDigestInput): { subject: string, text: string, html: string } {
  const farm = sanitizeHeaderText(input.farmName)
  const recipient = sanitizeHeaderText(input.recipientName)
  const weekLabel = sanitizeHeaderText(input.weekLabel)
  const dashboardUrl = safeDashboardUrl(input.dashboardUrl)
  const subject = `Open Farming weekly digest: ${farm} (${weekLabel})`

  const textLines = [
    subject,
    `Hello ${recipient},`,
    '',
    `- Flights completed: ${input.flightsCompleted}`,
    `- Open detections: ${input.openDetections}`,
    `- Modelled herbicide savings: ${input.herbicideSavedLitres} L (EUR ${input.inputCostSavedEur})`,
    `- Property security mode: ${input.securityMode} (${input.openSecurityIncidents} open incident(s))`,
    ...(input.expiryWarnings.length > 0
      ? ['', 'Upcoming expiries and maintenance:', ...input.expiryWarnings.map(w => `- ${cleanDashes(w)}`)]
      : []),
    '',
    `Open your console: ${dashboardUrl}`,
  ]

  const html = [
    '<div style="font-family:system-ui,-apple-system,sans-serif;max-width:620px;margin:0 auto;color:#10160d;">',
    `<h1 style="font-size:20px;margin:0 0 8px;">${escapeHtml(subject)}</h1>`,
    `<p style="color:#4c5745;">Hello ${escapeHtml(recipient)}, here is your weekly summary for <strong>${escapeHtml(farm)}</strong>.</p>`,
    '<table style="width:100%;border-collapse:collapse;margin:14px 0;">',
    `<tr><td style="padding:6px 8px;border-bottom:1px solid #e4e9db;"><strong>Flights completed</strong></td><td style="padding:6px 8px;border-bottom:1px solid #e4e9db;">${input.flightsCompleted}</td></tr>`,
    `<tr><td style="padding:6px 8px;border-bottom:1px solid #e4e9db;"><strong>Open detections</strong></td><td style="padding:6px 8px;border-bottom:1px solid #e4e9db;">${input.openDetections}</td></tr>`,
    `<tr><td style="padding:6px 8px;border-bottom:1px solid #e4e9db;"><strong>Modelled herbicide savings</strong></td><td style="padding:6px 8px;border-bottom:1px solid #e4e9db;">${input.herbicideSavedLitres} L (EUR ${input.inputCostSavedEur})</td></tr>`,
    `<tr><td style="padding:6px 8px;border-bottom:1px solid #e4e9db;"><strong>Security mode</strong></td><td style="padding:6px 8px;border-bottom:1px solid #e4e9db;">${escapeHtml(input.securityMode)} (${input.openSecurityIncidents} open)</td></tr>`,
    '</table>',
    input.expiryWarnings.length > 0
      ? `<h2 style="font-size:15px;">Upcoming expiries</h2><ul>${input.expiryWarnings.map(w => `<li>${escapeHtml(cleanDashes(w))}</li>`).join('')}</ul>`
      : '',
    `<p style="margin-top:16px;"><a href="${escapeHtml(dashboardUrl)}" style="color:#b34614;font-weight:600;">Open holding console</a></p>`,
    '</div>',
  ].join('')

  return { subject, text: textLines.join('\n'), html }
}
