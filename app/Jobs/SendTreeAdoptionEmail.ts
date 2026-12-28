import { db } from '@stacksjs/database'
import { mail } from '@stacksjs/email'
import { Job } from '@stacksjs/queue'

export interface SendTreeAdoptionEmailPayload {
  to: string
  subject: string
  text: string
  /** Missing when the design could not be rendered: the text goes out alone. */
  html?: string
}

async function isSuppressedAddress(email: string): Promise<boolean> {
  try {
    const row = await db
      .selectFrom('email_suppressions')
      .select(['id'])
      .where('email', '=', email.trim().toLowerCase())
      .executeTakeFirst()
    return Boolean(row)
  }
  catch {
    return false
  }
}

/**
 * Delivers transactional orchard tree adoption emails (confirmation, farmer
 * new-subscriber notice, seasonal journal update, shipment dispatched) while
 * honouring the holding's email suppression list.
 */
export default new Job({
  name: 'SendTreeAdoptionEmail',
  description: 'Deliver transactional orchard tree adoption, journal update, and shipment emails',
  queue: 'emails',
  tries: 4,
  backoff: [60, 300, 1800],

  async handle(payload: SendTreeAdoptionEmailPayload) {
    const to = String(payload.to ?? '').trim()
    if (!to || await isSuppressedAddress(to))
      return
    await mail.sendOrFail({
      to,
      subject: payload.subject,
      text: payload.text,
      html: payload.html,
      tag: 'transactional',
    })
  },
})
