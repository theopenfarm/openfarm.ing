import { config } from '@stacksjs/config'
import { mail, template } from '@stacksjs/email'
import { CONFIRM_TTL_DAYS, newsletterConfirmToken } from '../Support/newsletter'
import type { SiteLocale } from '../Support/translations'
import { fillPlaceholders, translationsFor } from '../Support/translations'

export interface SubscriptionConfirmRequestOptions {
  to: string
  /** The language of the page the visitor signed up on. */
  locale: SiteLocale
}

/** The site's public origin, from APP_URL, with a scheme and without a trailing slash. */
export function publicAppUrl(): string {
  const rawUrl = String(config.app.url || 'https://openfarm.ing').replace(/\/$/, '')
  return /^https?:\/\//.test(rawUrl) ? rawUrl : `https://${rawUrl}`
}

/**
 * Ask a new signup to confirm the address, in the language they signed up in.
 * The link opens a page with a confirm button rather than confirming on open,
 * because mail scanners fetch links in incoming mail.
 *
 * It carries no unsubscribe link: the address is not on any list until it is
 * confirmed, and ignoring the email is how to decline.
 *
 * Uses the `resources/emails/subscription-confirm-request.stx` template.
 */
export async function sendSubscriptionConfirmRequest(options: SubscriptionConfirmRequestOptions): Promise<void> {
  const { to, locale } = options
  const copy = translationsFor(locale).subscriptionConfirmEmail

  const appName = config.app.name || 'Open Farming'
  const appUrl = publicAppUrl()
  const pagesUrl = locale === 'en' ? appUrl : `${appUrl}/${locale}`
  const confirmUrl = `${pagesUrl}/subscribe/confirm?token=${encodeURIComponent(newsletterConfirmToken(to))}`
  const subject = fillPlaceholders(copy.subject, { appName })

  const { html, text } = await template('subscription-confirm-request', {
    variables: {
      lang: locale,
      appName,
      confirmUrl,
      title: subject,
      heading: copy.heading,
      intro: fillPlaceholders(copy.intro, { appName, email: to }),
      button: copy.button,
      expiry: fillPlaceholders(copy.expiry, { days: CONFIRM_TTL_DAYS }),
      ignore: copy.ignore,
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
  } as any)
}

export default sendSubscriptionConfirmRequest
