import { Action } from '@stacksjs/actions'
import { rateLimit } from '@stacksjs/router'
import { readTextBody } from '@stacksjs/router/body'
import { gates } from '../../Gates'
import { listCspViolationSummary, recordCspViolationPayload } from '../../Support/security/holding-audit'
import { requireScopedHolding } from '../../Support/session'

const MAX_CSP_REPORT_BYTES = 64 * 1024

/**
 * The report a browser sent. Browsers post it as `application/csp-report` or
 * `application/reports+json`, which the router leaves unread, so it is read
 * here. A report that is too large or not JSON is `null`, and nothing is stored.
 */
async function cspReportBody(request: RequestInstance): Promise<unknown> {
  const parsed = (request as unknown as { jsonBody?: unknown }).jsonBody
  if (parsed !== undefined)
    return parsed
  try {
    return JSON.parse(await readTextBody(request as unknown as Request, MAX_CSP_REPORT_BYTES))
  }
  catch {
    return null
  }
}

export const CspReportIngestAction = new Action({
  name: 'CspReportIngestAction',
  description: 'Ingest browser CSP Level 2 and Reporting API v1 violation reports safely',
  method: 'POST',

  async handle(request: RequestInstance) {
    await rateLimit('security-csp-report', 120).per('minute')
    const ingested = recordCspViolationPayload(await cspReportBody(request))
    return Response.json({ ok: true, accepted: ingested.length }, { status: 202 })
  },
})

export const CspReportSummaryAction = new Action({
  name: 'CspReportSummaryAction',
  description: 'Return deduplicated CSP violation buckets for security auditing',
  method: 'GET',

  async handle(request: RequestInstance) {
    await rateLimit('security-csp-summary', 30).per('minute')
    const scoped = await requireScopedHolding(request as unknown as { headers: Headers }, 'security:read')
    if (!scoped.ok)
      return scoped.response
    const isAdmin = scoped.actor.userId > 0
      ? await gates['access-admin']({ id: scoped.actor.userId, email: scoped.actor.email ?? '' } as never)
      : false
    if (!isAdmin)
      return Response.json({ ok: false, message: 'Administrator role required.' }, { status: 403, headers: scoped.headers })
    return Response.json({ ok: true, data: { buckets: listCspViolationSummary() } }, { headers: scoped.headers })
  },
})
