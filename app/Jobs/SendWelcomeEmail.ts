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

    log.debug(`[job] Sending welcome email to ${name} <${email}>`)

    const { html, text } = await template('welcome', {
      subject: 'Welcome to Open Farming',
      variables: { name, email },
    })

    await mail.send({
      to: email,
      subject: 'Welcome to Open Farming',
      html,
      text,
    })

    log.info(`[job] Welcome email sent to ${email}`)
  },
})
