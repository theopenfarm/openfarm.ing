import { mail } from '@stacksjs/email'
import { Job } from '@stacksjs/queue'

/** Mails the team about a booked visit. A mail the provider refuses is tried again: each one is a farmer waiting for a call. */
export default new Job({
  name: 'SendVisitBookingNotice',
  description: 'Mail the team when a farmer books a visit',
  queue: 'emails',
  tries: 5,
  backoff: [60, 300, 1800, 7200],

  async handle(payload: { to: string, replyTo: string, subject: string, text: string, html?: string }) {
    await mail.sendOrFail({ ...payload, tag: 'transactional' })
  },
})
