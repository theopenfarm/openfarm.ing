import { config } from '@stacksjs/config'
import { mail, template } from '@stacksjs/email'
import { features } from '../Support/content/features'
import { newsletterUnsubscribeLinks } from '../Support/newsletter'
import type { SiteLocale } from '../Support/translations'
import { fillPlaceholders, translationsFor } from '../Support/translations'

export interface SubscriptionConfirmationOptions {
  to: string
  /** The language of the page the visitor signed up on. */
  locale: SiteLocale
}

/**
 * Send a subscription confirmation email with an unsubscribe link, in the
 * language the visitor signed up in, linking to that language's pages.
 *
 * The unsubscribe link and the one-click List-Unsubscribe header carry a
 * token signed for the address. They used to carry the subscriber's uuid,
 * which was never stored (the subscribers table has no uuid column), so the
 * unsubscribe route found nobody and neither link worked.
 *
 * Uses the `resources/emails/subscription-confirmation.stx` template.
 */
export async function sendSubscriptionConfirmation(options: SubscriptionConfirmationOptions): Promise<void> {
  const { to, locale } = options
  const copy = translationsFor(locale).subscriptionEmail

  const appName = config.app.name || 'Open Farming'
  const rawUrl = String(config.app.url || 'https://openfarm.ing').replace(/\/$/, '')
  const appUrl = /^https?:\/\//.test(rawUrl) ? rawUrl : `https://${rawUrl}`
  const unsubscribe = newsletterUnsubscribeLinks(to, appUrl, locale)
  const pagesUrl = locale === 'en' ? appUrl : `${appUrl}/${locale}`
  const subject = fillPlaceholders(copy.subject, { appName })

  const { html, text } = await template('subscription-confirmation', {
    variables: {
      lang: locale,
      appName,
      pagesUrl,
      docsUrl: `${appUrl}/docs/`,
      unsubscribeUrl: unsubscribe.page,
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
      'List-Unsubscribe': `<${unsubscribe.oneClick}>`,
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    },
  } as any)
}

export default sendSubscriptionConfirmation
