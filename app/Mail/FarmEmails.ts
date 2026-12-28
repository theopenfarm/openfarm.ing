import type { FarmEmail } from '../Support/farms/notifications'
import type { SiteLocale } from '../Support/translations'
import { config } from '@stacksjs/config'
import { db } from '@stacksjs/database'
import { mail, template } from '@stacksjs/email'
import { accountPreferences } from '../Support/account-preferences'
import { CLAIM_CODE_MINUTES, issueClaimCode } from '../Support/farms/claims'
import { publicPersonName } from '../Support/farms/fields'
import { queueQuestionEmail } from '../Support/farms/notifications'
import { getNotificationSnoozeUntil, holdingNotificationRecipients, isChannelEnabledForUser } from '../Support/notifications/inbox'
import { fillPlaceholders, siteLocale, translationsFor } from '../Support/translations'
import { localizedSiteUrl } from './AccountEmails'

/** The emails around a farm's public page. All of them use `resources/emails/farm-notice.stx`. */

interface FarmNotice {
  to: string
  locale: SiteLocale
  subject: string
  intro: string
  code?: string
  /** What somebody else wrote, set apart from our own words. */
  quote?: string
  detail: string
  button?: { text: string, path: string }
  /** Why it was sent and where to turn it off, for mail that can be turned off. */
  footer?: { text: string, link: string, path: string }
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

async function send({ to, locale, subject, intro, code, quote, detail, button, footer }: FarmNotice): Promise<void> {
  if (!to || await isSuppressed(to))
    return
  const { html, text } = await template('farm-notice', {
    subject,
    variables: {
      lang: locale,
      heading: subject,
      intro,
      code: code ?? '',
      quote: quote ?? '',
      detail,
      buttonText: button?.text ?? '',
      buttonUrl: button ? siteUrl(button.path, locale) : '',
      footer: footer?.text ?? '',
      footerLink: footer?.link ?? '',
      footerUrl: footer ? siteUrl(footer.path, locale) : '',
    },
  })
  await mail.sendOrFail({ tag: 'transactional', to, subject, html, text })
}

/**
 * A question to somebody who runs the page. What was true when it was asked is
 * looked up again: it may be answered or taken back by now, and they may have
 * left the team or turned these emails off.
 */
async function sendQuestion(questionId: number, userId: number): Promise<void> {
  const [row] = await db.unsafe<Record<string, unknown>>(`
    SELECT q.body, p.name, p.farm_id, a.name AS person
    FROM farm_questions q JOIN farm_profiles p ON p.id = q.farm_profile_id LEFT JOIN users a ON a.id = q.user_id
    WHERE q.id = ? AND q.answered_at IS NULL AND q.dismissed_at IS NULL AND q.hidden_at IS NULL AND p.farm_id IS NOT NULL`, [questionId])
  if (!row)
    return
  const farmId = Number(row.farm_id)
  const recipient = (await holdingNotificationRecipients(farmId, 'profile:write')).find(person => person.userId === userId)
  if (!recipient || !await isChannelEnabledForUser(userId, 'email', 'operations'))
    return
  const account = await db.selectFrom('users').select(['email_verified_at']).where('id', '=', userId).executeTakeFirst()
  if (!account?.email_verified_at)
    return
  // Snoozed since it was queued: it goes out when that ends.
  if (getNotificationSnoozeUntil(userId)) {
    await queueQuestionEmail('question', questionId, userId)
    return
  }
  const { locale } = await accountPreferences(userId)
  const { farmEmails: copy, farmNotices, notificationsCenter } = translationsFor(locale)
  const values = { appName: appName(), farm: String(row.name), person: publicPersonName(row.person) || farmNotices.somebody, category: notificationsCenter.cat.operations }
  await send({
    to: recipient.email,
    locale,
    subject: fillPlaceholders(copy.questionSubject, values, locale),
    intro: fillPlaceholders(copy.questionIntro, values, locale),
    quote: String(row.body),
    detail: copy.questionDetail,
    button: { text: copy.questionButton, path: `/dashboard/profile?farm=${farmId}#questions` },
    footer: { text: fillPlaceholders(copy.questionFooter, values, locale), link: copy.questionSettings, path: '/dashboard/notifications#channels' },
  })
}

/** The farm's answer, to whoever asked. Looked up again when it is sent: the page may be offline or the question taken down by now. */
async function sendAnswer(questionId: number, userId: number): Promise<void> {
  const [row] = await db.unsafe<Record<string, unknown>>(`
    SELECT q.body, q.answer, p.name, p.slug, u.email, u.email_verified_at
    FROM farm_questions q JOIN farm_profiles p ON p.id = q.farm_profile_id JOIN users u ON u.id = q.user_id
    WHERE q.id = ? AND q.user_id = ? AND q.answer IS NOT NULL AND q.hidden_at IS NULL AND p.status = 'published' AND u.disabled_at IS NULL`, [questionId, userId])
  if (!row?.email_verified_at || !await isChannelEnabledForUser(userId, 'email', 'operations'))
    return
  if (getNotificationSnoozeUntil(userId)) {
    await queueQuestionEmail('answer', questionId, userId)
    return
  }
  const { locale } = await accountPreferences(userId)
  const copy = translationsFor(locale).farmEmails
  const values = { appName: appName(), farm: String(row.name), question: String(row.body) }
  await send({
    to: String(row.email),
    locale,
    subject: fillPlaceholders(copy.answerSubject, values, locale),
    intro: fillPlaceholders(copy.answerIntro, values, locale),
    quote: String(row.answer),
    detail: copy.answerDetail,
    button: { text: copy.answerButton, path: `/farms/${String(row.slug)}#question-${questionId}` },
  })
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

  if (email.kind === 'question') {
    await sendQuestion(Number(email.questionId), Number(email.userId))
    return
  }

  if (email.kind === 'answer') {
    await sendAnswer(Number(email.questionId), Number(email.userId))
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
