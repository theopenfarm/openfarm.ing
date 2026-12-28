import type { FarmEmail } from '../Support/farms/notifications'
import type { SiteLocale } from '../Support/translations'
import { config } from '@stacksjs/config'
import { db } from '@stacksjs/database'
import { mail, template } from '@stacksjs/email'
import { accountPreferences } from '../Support/account-preferences'
import { CLAIM_CODE_MINUTES, issueClaimCode } from '../Support/farms/claims'
import { fillPlaceholders, siteLocale, translationsFor } from '../Support/translations'
import { localizedSiteUrl } from './AccountEmails'

/** The emails around a farm's public page. All of them use `resources/emails/farm-notice.stx`. */

interface FarmNotice {
  to: string
  locale: SiteLocale
  subject: string
  intro: string
  code?: string
  detail: string
  button?: { text: string, path: string }
}

const appName = (): string => config.app.name || 'Open Farming'

function siteUrl(path: string, locale: SiteLocale): string {
  const base = String(config.app.url || 'https://openfarm.ing').replace(/\/$/, '')
  return localizedSiteUrl(`${/^https?:\/\//.test(base) ? base : `https://${base}`}${path}`, locale)
}

/** Whether mail to this address bounced or was turned away before. */
async function isSuppressed(email: string): Promise<boolean> {
  return Boolean(await db.selectFrom('email_suppressions').select(['id']).where('email', '=', email.trim().toLowerCase()).executeTakeFirst())
}

async function send({ to, locale, subject, intro, code, detail, button }: FarmNotice): Promise<void> {
  if (!to || await isSuppressed(to))
    return
  const { html, text } = await template('farm-notice', {
    subject,
    variables: { lang: locale, heading: subject, intro, code: code ?? '', detail, buttonText: button?.text ?? '', buttonUrl: button ? siteUrl(button.path, locale) : '' },
  })
  await mail.sendOrFail({ tag: 'transactional', to, subject, html, text })
}

export async function deliverFarmEmail(email: FarmEmail): Promise<void> {
  if (email.kind === 'claim_code') {
    const issued = await issueClaimCode(Number(email.claimId))
    if (!issued)
      return
    const locale = siteLocale(email.locale)
    const copy = translationsFor(locale).farmEmails
    const values = { appName: appName(), farm: issued.farmName, minutes: CLAIM_CODE_MINUTES }
    await send({
      to: issued.email,
      locale,
      subject: fillPlaceholders(copy.codeSubject, values, locale),
      intro: fillPlaceholders(copy.codeIntro, values, locale),
      code: issued.code,
      detail: fillPlaceholders(copy.codeDetail, values, locale),
    })
    return
  }

  if (email.kind === 'claim_decided') {
    const [row] = await db.unsafe<Record<string, unknown>>('SELECT c.status, c.user_id, c.target_farm_id, c.decision_note, p.name, p.slug, u.email FROM farm_claims c JOIN farm_profiles p ON p.id = c.farm_profile_id JOIN users u ON u.id = c.user_id WHERE c.id = ?', [Number(email.claimId)])
    if (!row || (row.status !== 'approved' && row.status !== 'rejected'))
      return
    const approved = row.status === 'approved'
    const { locale } = await accountPreferences(Number(row.user_id))
    const copy = translationsFor(locale).farmEmails
    const values = { appName: appName(), farm: String(row.name) }
    await send({
      to: String(row.email ?? ''),
      locale,
      subject: fillPlaceholders(approved ? copy.approvedSubject : copy.rejectedSubject, values, locale),
      intro: fillPlaceholders(approved ? copy.approvedIntro : copy.rejectedIntro, values, locale),
      detail: approved ? copy.approvedDetail : String(row.decision_note || copy.rejectedDetail),
      button: approved
        ? { text: copy.approvedButton, path: `/dashboard/profile?farm=${Number(row.target_farm_id)}` }
        : { text: copy.rejectedButton, path: `/farms/claim?farm=${String(row.slug)}` },
    })
    return
  }

  const [report] = await db.unsafe<Record<string, unknown>>('SELECT r.status, r.reporter_email, p.name FROM farm_reports r JOIN farm_profiles p ON p.id = r.farm_profile_id WHERE r.id = ?', [Number(email.reportId)])
  if (!report?.reporter_email || report.status === 'open')
    return
  const locale = siteLocale(email.locale)
  const copy = translationsFor(locale).farmEmails
  const values = { appName: appName(), farm: String(report.name) }
  await send({
    to: String(report.reporter_email),
    locale,
    subject: fillPlaceholders(copy.reportSubject, values, locale),
    intro: fillPlaceholders(report.status === 'upheld' ? copy.reportUpheld : copy.reportDismissed, values, locale),
    detail: copy.reportDetail,
  })
}
