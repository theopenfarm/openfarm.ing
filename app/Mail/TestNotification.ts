import type { SiteLocale } from '../Support/translations'
import { translationsFor } from '../Support/translations'
import { layOut } from './layout'

/** The email somebody sends themselves from the notification settings. */
export async function composeTestNotification(locale: SiteLocale, url: string): Promise<{ subject: string, text: string, html?: string }> {
  const { testTitle, testBody, openInbox } = translationsFor(locale).notificationsCenter
  return {
    subject: testTitle,
    text: `${testTitle}\n\n${testBody}\n\n${url}`,
    html: await layOut('details-notice', testTitle, { lang: locale, heading: testTitle, intro: testBody, buttonText: openInbox, buttonUrl: url }),
  }
}
