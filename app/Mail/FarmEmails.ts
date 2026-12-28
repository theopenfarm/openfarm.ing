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

/** The finished email. Exported for the guide, which shows every email as it goes out. */
export async function renderFarmNotice({ locale, subject, intro, code, quote, detail, button, footer }: FarmNotice): Promise<{ subject: string, html: string, text: string }> {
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
  return { subject, html, text }
}

async function send(notice: FarmNotice): Promise<void> {
  const { to } = notice
  if (!to || await isSuppressed(to))
    return
  await mail.sendOrFail({ tag: 'transactional', to, ...await renderFarmNotice(notice) })
}

/** The code that proves somebody can read the farm's own mail. */
export function claimCodeNotice(to: string, locale: SiteLocale, { farm, code }: { farm: string, code: string }): FarmNotice {
  const copy = translationsFor(locale).farmEmails
  const values = { appName: appName(), farm, minutes: CLAIM_CODE_MINUTES }
  return {
    to,
    locale,
    subject: fillPlaceholders(copy.codeSubject, values, locale),
    intro: fillPlaceholders(copy.codeIntro, values, locale),
    code,
    detail: fillPlaceholders(copy.codeDetail, values, locale),
  }
}

/** What staff decided about a claim. `note` is what they wrote when they turned it down. */
export function claimDecisionNotice(to: string, locale: SiteLocale, { farm, slug, farmId, approved, note }: { farm: string, slug: string, farmId: number, approved: boolean, note?: string }): FarmNotice {
  const copy = translationsFor(locale).farmEmails
  const values = { appName: appName(), farm }
  return {
    to,
    locale,
    subject: fillPlaceholders(approved ? copy.approvedSubject : copy.rejectedSubject, values, locale),
    intro: fillPlaceholders(approved ? copy.approvedIntro : copy.rejectedIntro, values, locale),
    detail: approved ? copy.approvedDetail : note || copy.rejectedDetail,
    button: approved
      ? { text: copy.approvedButton, path: `/dashboard/profile?farm=${farmId}` }
      : { text: copy.rejectedButton, path: `/farms/claim?farm=${slug}` },
  }
}

/** A visitor's question, to somebody who runs the page. `person` is null when the asker has no name to show. */
export function questionNotice(to: string, locale: SiteLocale, { farm, farmId, person, question }: { farm: string, farmId: number, person: string | null, question: string }): FarmNotice {
  const { farmEmails: copy, farmNotices, notificationsCenter } = translationsFor(locale)
  const values = { appName: appName(), farm, person: person || farmNotices.somebody, category: notificationsCenter.cat.operations }
  return {
    to,
    locale,
    subject: fillPlaceholders(copy.questionSubject, values, locale),
    intro: fillPlaceholders(copy.questionIntro, values, locale),
    quote: question,
    detail: copy.questionDetail,
    button: { text: copy.questionButton, path: `/dashboard/profile?farm=${farmId}#questions` },
    footer: { text: fillPlaceholders(copy.questionFooter, values, locale), link: copy.questionSettings, path: '/dashboard/notifications#channels' },
  }
}

/** The farm's answer, to whoever asked. */
export function answerNotice(to: string, locale: SiteLocale, { farm, slug, questionId, question, answer }: { farm: string, slug: string, questionId: number, question: string, answer: string }): FarmNotice {
  const copy = translationsFor(locale).farmEmails
  const values = { appName: appName(), farm, question }
  return {
    to,
    locale,
    subject: fillPlaceholders(copy.answerSubject, values, locale),
    intro: fillPlaceholders(copy.answerIntro, values, locale),
    quote: answer,
    detail: copy.answerDetail,
    button: { text: copy.answerButton, path: `/farms/${slug}#question-${questionId}` },
  }
}

/** What came of a report. */
export function reportNotice(to: string, locale: SiteLocale, { farm, upheld }: { farm: string, upheld: boolean }): FarmNotice {
  const copy = translationsFor(locale).farmEmails
  const values = { appName: appName(), farm }
  return {
    to,
    locale,
    subject: fillPlaceholders(copy.reportSubject, values, locale),
    intro: fillPlaceholders(upheld ? copy.reportUpheld : copy.reportDismissed, values, locale),
    detail: copy.reportDetail,
  }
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
  await send(questionNotice(recipient.email, locale, { farm: String(row.name), farmId, person: publicPersonName(row.person), question: String(row.body) }))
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
  await send(answerNotice(String(row.email), locale, { farm: String(row.name), slug: String(row.slug), questionId, question: String(row.body), answer: String(row.answer) }))
}

export async function deliverFarmEmail(email: FarmEmail): Promise<void> {
  if (email.kind === 'claim_code') {
    const issued = await issueClaimCode(Number(email.claimId))
    if (!issued)
      return
    await send(claimCodeNotice(issued.email, siteLocale(email.locale), { farm: issued.farmName, code: issued.code }))
    return
  }

  if (email.kind === 'claim_decided') {
    const [row] = await db.unsafe<Record<string, unknown>>('SELECT c.status, c.user_id, c.target_farm_id, c.decision_note, p.name, p.slug, u.email FROM farm_claims c JOIN farm_profiles p ON p.id = c.farm_profile_id JOIN users u ON u.id = c.user_id WHERE c.id = ?', [Number(email.claimId)])
    if (!row || (row.status !== 'approved' && row.status !== 'rejected'))
      return
    const { locale } = await accountPreferences(Number(row.user_id))
    await send(claimDecisionNotice(String(row.email ?? ''), locale, {
      farm: String(row.name),
      slug: String(row.slug),
      farmId: Number(row.target_farm_id),
      approved: row.status === 'approved',
      note: String(row.decision_note || ''),
    }))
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
  await send(reportNotice(String(report.reporter_email), siteLocale(email.locale), { farm: String(report.name), upheld: report.status === 'upheld' }))
}
