import { mail, template } from '@stacksjs/email'
import { log } from '@stacksjs/logging'
import { Job } from '@stacksjs/queue'

export default new Job({
  name: 'SendWelcomeEmail',
  description: 'Send a welcome email to a new user',
  queue: 'emails',
  tries: 3,
  backoff: 60,
  timeout: 30,

  async handle(payload: { email: string, name: string }) {
    const email = String(payload?.email ?? '').trim().toLowerCase()
    const name = String(payload?.name ?? '').trim() || 'there'

    if (!email) {
      log.warn('[job] SendWelcomeEmail: no email provided')
      return
    }


    const { html, text } = await template('welcome', {
      subject: 'Welcome to Open Farming',
      variables: { name, email },
    })

    // Throws when the provider refuses or cannot be reached, so the queue
    // retries the job instead of logging a welcome that never went out.
    await mail.sendOrFail({
      to: email,
      subject: 'Welcome to Open Farming',
      html,
      text,
    })

    // The address is personal data, and the mail log already has it.
    log.info('[job] Welcome email sent')
  },
})
