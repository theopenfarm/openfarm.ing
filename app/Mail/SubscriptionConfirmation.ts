import { config } from '@stacksjs/config'
import { mail, template } from '@stacksjs/email'
import { url } from '@stacksjs/router'

export interface SubscriptionConfirmationOptions {
  to: string
  subscriberUuid: string
}

/**
 * Send a subscription confirmation email with an unsubscribe link.
 *
 * Uses the `resources/emails/subscription-confirmation.stx` template.
 */
export async function sendSubscriptionConfirmation(options: SubscriptionConfirmationOptions): Promise<void> {
  const { to, subscriberUuid } = options

  const appName = config.app.name || 'Open Farming'
  const rawUrl = String(config.app.url || 'https://openfarm.ing').replace(/\/$/, '')
  const appUrl = /^https?:\/\//.test(rawUrl) ? rawUrl : `https://${rawUrl}`
  const unsubscribeUrl = url('email.unsubscribe', { token: subscriberUuid })

  const { html, text } = await template('subscription-confirmation', {
    variables: {
      email: to,
      unsubscribeUrl,
      appName,
      appUrl,
    },
    subject: `You are on the ${appName} waitlist`,
  })

  await mail.send({
    to: [to],
    from: {
      name: config.email.from?.name || appName,
      address: config.email.from?.address || 'hello@openfarm.ing',
    },
    subject: `You are on the ${appName} waitlist`,
    html,
    text,
    headers: {
      'List-Unsubscribe': `<${unsubscribeUrl}>`,
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    },
  } as any)
}

export default sendSubscriptionConfirmation
