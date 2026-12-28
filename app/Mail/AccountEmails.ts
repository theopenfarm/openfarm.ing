import type { PasswordResetDelivery } from '@stacksjs/auth'
import { config } from '@stacksjs/config'
import { db } from '@stacksjs/database'
import { mail, template } from '@stacksjs/email'
import type { FarmTeamRole } from '../Support/team/access'
import type { SiteLocale } from '../Support/translations'
import { isAdministratorNow } from '../Support/staff-invitations'
import { fillPlaceholders, formatDateTime, formatDay, translationsFor } from '../Support/translations'

/**
 * The account emails the app sends itself, in the language of the page the
 * person used. The templates (`resources/emails/*.stx`) read their own text
 * from the translations; these senders pass the language and the links.
 *
 * The framework still sends the two emails about a changed address and the
 * notice after a password reset. It passes no language, so those arrive in English.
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

/** Asks a new account to confirm its address (`sendAddressConfirmation` issues the link). */
export async function sendAddressConfirmationEmail({ to, name, url, expireMinutes, locale }: { to: string, name: string, url: string, expireMinutes: number, locale: SiteLocale }): Promise<void> {
  const copy = translationsFor(locale).verificationEmail
  const subject = fillPlaceholders(copy.subject, { appName: appName() }, locale)
  const { html, text } = await template('email-verification', { subject, variables: { lang: locale, userName: name, verificationUrl: url, expiryMinutes: expireMinutes } })
  // Nobody gets into a new account's data without this link, so it goes out even when the design fails.
  const plain = `${name ? fillPlaceholders(copy.greeting, { name }, locale) : copy.greetingNoName}\n\n${copy.button}: ${url}\n\n${copy.notYou}`
  await mail.sendOrFail({ tag: 'transactional', to, subject, ...html ? { html } : {}, text: text || plain })
}

/** Tells the holder of an account that somebody signed up with its address. */
export async function sendAccountExistsEmail({ to, locale }: { to: string, locale: SiteLocale }): Promise<void> {
  const subject = fillPlaceholders(translationsFor(locale).accountExistsEmail.subject, { appName: appName() }, locale)
  const { html, text } = await template('account-exists', { subject, variables: { lang: locale } })
  await mail.sendOrFail({ tag: 'transactional', to, subject, html, text })
}

export interface TeamInvitationEmail {
  to: string
  locale: SiteLocale
  holding: string
  /** The address of whoever gave the access, which is confirmed, unlike a name. */
  inviter: string
  role: FarmTeamRole
  expiresAt: string | null
  hasAccount: boolean
}

/** Tells somebody they were given a role on a holding, and how to get in. */
export async function sendTeamInvitationEmail({ to, locale, holding, inviter, role, expiresAt, hasAccount }: TeamInvitationEmail): Promise<void> {
  const copy = translationsFor(locale)
  const subject = fillPlaceholders(copy.teamInvitationEmail.subject, { appName: appName(), holding }, locale)
  const { html, text } = await template('team-invitation', {
    subject,
    variables: { lang: locale, email: to, holding, inviter, role: copy.enums.teamRole[role], until: expiresAt ? formatDay(expiresAt, locale) : '', hasAccount },
  })
  await mail.sendOrFail({ tag: 'transactional', to, subject, html, text })
}

/** Asks somebody to become an administrator. The page behind the button tells them what is still missing. */
export async function sendStaffInvitationEmail({ to, locale, inviter, expiresAt }: { to: string, locale: SiteLocale, inviter: string, expiresAt: string }): Promise<void> {
  const copy = translationsFor(locale).staffInvitationEmail
  const values = { appName: appName(), inviter: inviter || appName(), email: to, date: formatDay(expiresAt, locale) }
  const subject = fillPlaceholders(copy.subject, values, locale)
  const base = String(config.app.url || 'https://openfarm.ing').replace(/\/$/, '')
  const { html, text } = await template('farm-notice', {
    subject,
    variables: {
      lang: locale,
      heading: subject,
      intro: fillPlaceholders(copy.intro, values, locale),
      detail: fillPlaceholders(copy.detail, values, locale),
      buttonText: copy.button,
      buttonUrl: localizedSiteUrl(`${/^https?:\/\//.test(base) ? base : `https://${base}`}/account/admin-invitation`, locale),
      footer: copy.ignore,
    },
  })
  await mail.sendOrFail({ tag: 'transactional', to, subject, html, text })
}

/** The email with a password link. `setup` is the first password of an account somebody else created. */
export async function composePasswordEmail({ purpose, url, email, expireMinutes, name, administrator, locale }: { purpose: PasswordResetDelivery['purpose'], url: string, email: string, expireMinutes: number, name: string, administrator: boolean, locale: SiteLocale }): Promise<{ subject: string, html: string, text: string }> {
  const copy = translationsFor(locale).passwordResetEmail
  const subject = fillPlaceholders(purpose === 'setup' ? copy.subjectSetup : copy.subject, { appName: appName() }, locale)
  const { html, text } = await template('password-reset', {
    subject,
    variables: { lang: locale, resetUrl: localizedSiteUrl(url, locale), expireMinutes, purpose, email, name, administrator },
  })
  return { subject, html, text }
}

/**
 * The password reset (or first password) link, as the framework's `deliver`
 * hook. The link opens the reset page in the same language.
 */
export async function sendPasswordResetEmail(delivery: PasswordResetDelivery, locale: SiteLocale): Promise<void> {
  const setup = delivery.purpose === 'setup'
  const person = setup ? await db.selectFrom('users').select(['name']).where('id', '=', delivery.userId).executeTakeFirst() : undefined
  const email = await composePasswordEmail({
    purpose: delivery.purpose,
    url: delivery.url,
    email: delivery.email,
    expireMinutes: Math.max(1, Math.round((delivery.expiresAt.getTime() - Date.now()) / 60_000)),
    name: person?.name ?? '',
    administrator: setup && await isAdministratorNow(delivery.userId),
    locale,
  })
  await mail.sendOrFail({ tag: 'transactional', to: delivery.email, ...email })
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
