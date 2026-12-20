import { config } from '@stacksjs/config'
import { mail, template } from '@stacksjs/email'
import { features } from '../Support/content/features'
import { newsletterUnsubscribeLinks } from '../Support/newsletter'
import type { SiteLocale } from '../Support/translations'
import { fillPlaceholders, translationsFor } from '../Support/translations'
import { publicAppUrl } from './SubscriptionConfirmRequest'

export interface SubscriptionConfirmationOptions {
  to: string
  /** The language of the page the visitor signed up on. */
  locale: SiteLocale
}

/**
 * Welcome a subscriber once they have confirmed their address, in the
 * language they signed up in, linking to that language's pages.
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
  const appUrl = publicAppUrl()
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
