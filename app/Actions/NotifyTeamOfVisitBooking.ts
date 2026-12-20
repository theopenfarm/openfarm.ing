import { Action } from '@stacksjs/actions'
import { config } from '@stacksjs/config'
import { mail } from '@stacksjs/email'
import { log } from '@stacksjs/logging'
import { composeVisitBookingNotice } from '../Mail/VisitBookingNotice'

interface DemoRequestPayload {
  name?: unknown
  email?: unknown
  farm_name?: unknown
  segment?: unknown
  hectares?: unknown
  message?: unknown
  source?: unknown
}

/**
 * Listener for `demorequest:created`: tell the team a farmer booked a visit.
 *
 * The booking is also synced to the CRM, but that sync is best effort; this
 * mail goes to the address the contact page prints, with the farmer as the
 * reply-to, so a booking is never only a database row nobody looks at.
 */
export default new Action({
  name: 'NotifyTeamOfVisitBooking',
  description: 'Mail the team when a farmer books a visit',

  async handle(payload: DemoRequestPayload | undefined) {
    const email = String(payload?.email ?? '').trim()
    const name = String(payload?.name ?? '').trim()
    if (!email || !name)
      return { ok: false }

    const team = config.email.from?.address
    if (!team) {
      log.error('[visit-booking] no team address configured in config/email.ts, booking not announced')
      return { ok: false }
    }

    const hectares = payload?.hectares == null || payload.hectares === '' ? null : Number(payload.hectares)
    const notice = composeVisitBookingNotice({
      name,
      email,
      farmName: String(payload?.farm_name ?? ''),
      segment: String(payload?.segment ?? ''),
      hectares: Number.isFinite(hectares) ? hectares : null,
      message: String(payload?.message ?? ''),
      source: String(payload?.source ?? ''),
    })

    try {
      const result = await mail.send({ to: team, replyTo: email, subject: notice.subject, text: notice.text, html: notice.html, tag: 'transactional' })
      if (!result.success)
        log.error(`[visit-booking] team notice not sent: ${result.message}`)
      return { ok: result.success }
    }
    catch (error) {
      log.error(`[visit-booking] team notice failed: ${error instanceof Error ? error.message : String(error)}`)
      return { ok: false }
    }
  },
})
