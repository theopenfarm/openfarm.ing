import { config } from '@stacksjs/config'
import { mail, template } from '@stacksjs/email'
import { url } from '@stacksjs/router'
import { features } from '../Support/content/features'
import type { SiteLocale } from '../Support/translations'
import { fillPlaceholders, translationsFor } from '../Support/translations'

export interface SubscriptionConfirmationOptions {
  to: string
  subscriberUuid: string
  /** The language of the page the visitor signed up on. */
  locale: SiteLocale
}

/**
 * Send a subscription confirmation email with an unsubscribe link, in the
 * language the visitor signed up in, linking to that language's pages.
 *
 * Uses the `resources/emails/subscription-confirmation.stx` template.
 */
export async function sendSubscriptionConfirmation(options: SubscriptionConfirmationOptions): Promise<void> {
  const { to, subscriberUuid, locale } = options
  const copy = translationsFor(locale).subscriptionEmail

  const appName = config.app.name || 'Open Farming'
  const rawUrl = String(config.app.url || 'https://openfarm.ing').replace(/\/$/, '')
  const appUrl = /^https?:\/\//.test(rawUrl) ? rawUrl : `https://${rawUrl}`
  const unsubscribeUrl = url('email.unsubscribe', { token: subscriberUuid })
  const pagesUrl = locale === 'en' ? appUrl : `${appUrl}/${locale}`
  const subject = fillPlaceholders(copy.subject, { appName })

  const { html, text } = await template('subscription-confirmation', {
    variables: {
      lang: locale,
      appName,
      pagesUrl,
      docsUrl: `${appUrl}/docs/`,
      unsubscribeUrl,
      title: fillPlaceholders(copy.title, { appName }),
      heading: copy.heading,
      intro: copy.intro,
      browse: fillPlaceholders(copy.browse, { count: features.length }),
      readReport: copy.readReport,
      capabilities: copy.capabilities,
      buildGuides: copy.buildGuides,
      registerFarm: copy.registerFarm,
      reason: fillPlaceholders(copy.reason, { email: to, site: appUrl }),
      unsubscribe: copy.unsubscribe,
    },
    subject,
  })

  await mail.send({
    to: [to],
    from: {
      name: config.email.from?.name || appName,
      address: config.email.from?.address || 'hello@openfarm.ing',
    },
    subject,
    html,
    text,
    headers: {
      'List-Unsubscribe': `<${unsubscribeUrl}>`,
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    },
  } as any)
}

export default sendSubscriptionConfirmation
