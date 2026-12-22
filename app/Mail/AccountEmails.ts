import type { PasswordResetDelivery } from '@stacksjs/auth'
import { config } from '@stacksjs/config'
import { mail, template } from '@stacksjs/email'
import type { SiteLocale } from '../Support/translations'
import { fillPlaceholders, formatDateTime, translationsFor } from '../Support/translations'

/**
 * The account emails the app sends itself, in the language of the page the
 * person used. The templates (`resources/emails/*.stx`) read their own text
 * from the translations; these senders pass the language and the links.
 *
 * The framework still sends the address confirmations and the notice after a
 * password reset. It passes no language, so those arrive in English.
 */

function appName(): string {
  return config.app.name || 'Open Farming'
}

/** A site link in the given language: `/de/dashboard` for German. */
export function localizedSiteUrl(url: string, locale: SiteLocale): string {
  if (locale === 'en')
    return url
  const parsed = new URL(url)
  if (parsed.pathname !== `/${locale}` && !parsed.pathname.startsWith(`/${locale}/`))
    parsed.pathname = `/${locale}${parsed.pathname === '/' ? '' : parsed.pathname}`
  return parsed.toString()
}

export interface WelcomeEmailOptions {
  to: string
  name: string
  locale: SiteLocale
}

/** The welcome email for a new account. Throws when the provider refuses, so the queue retries. */
export async function sendWelcomeEmail({ to, name, locale }: WelcomeEmailOptions): Promise<void> {
  const subject = fillPlaceholders(translationsFor(locale).welcomeEmail.subject, { appName: appName() }, locale)
  const { html, text } = await template('welcome', { subject, variables: { name, lang: locale } })
  await mail.sendOrFail({ tag: 'transactional', to, subject, html, text })
}

/** Tells the holder of an account that somebody signed up with its address. */
export async function sendAccountExistsEmail({ to, locale }: { to: string, locale: SiteLocale }): Promise<void> {
  const subject = fillPlaceholders(translationsFor(locale).accountExistsEmail.subject, { appName: appName() }, locale)
  const { html, text } = await template('account-exists', { subject, variables: { lang: locale } })
  await mail.sendOrFail({ tag: 'transactional', to, subject, html, text })
}

/**
 * The password reset (or first password) link, as the framework's `deliver`
 * hook. The link opens the reset page in the same language.
 */
export async function sendPasswordResetEmail(delivery: PasswordResetDelivery, locale: SiteLocale): Promise<void> {
  const copy = translationsFor(locale).passwordResetEmail
  const setup = delivery.purpose === 'setup'
  const subject = fillPlaceholders(setup ? copy.subjectSetup : copy.subject, { appName: appName() }, locale)
  const expireMinutes = Math.max(1, Math.round((delivery.expiresAt.getTime() - Date.now()) / 60_000))
  const { html, text } = await template('password-reset', {
    subject,
    variables: {
      lang: locale,
      resetUrl: localizedSiteUrl(delivery.url, locale),
      expireMinutes,
      purpose: delivery.purpose,
    },
  })
  await mail.sendOrFail({ tag: 'transactional', to: delivery.email, subject, html, text })
}

/** The notice after a password is changed from the account page, in the account's language. */
export async function sendPasswordChangedEmail(to: string, locale: SiteLocale): Promise<void> {
  const subject = fillPlaceholders(translationsFor(locale).passwordChangedEmail.subject, { appName: appName() }, locale)
  const { html, text } = await template('password-changed', {
    subject,
    variables: { lang: locale, changedAt: formatDateTime(new Date().toISOString(), locale), supportEmail: config.app.supportEmail || config.email.from?.address || '' },
  })
  await mail.sendOrFail({ tag: 'transactional', to, subject, html, text })
}
