import { Action } from '@stacksjs/actions'
import { log } from '@stacksjs/logging'
import { defer, rateLimit } from '@stacksjs/router'
import { sendSubscriptionConfirmation } from '../../Mail/SubscriptionConfirmation'
import { syncCommsHqContact } from '../../Support/commshq'
import { localePrefixFromRequest, seeOther, wantsHtml } from '../../Support/formResponse'
import { confirmNewsletterSignup, emailFromConfirmToken } from '../../Support/newsletter'
import { siteLocale } from '../../Support/translations'

/**
 * The button on `/subscribe/confirm`, which the confirmation email links to.
 *
 * Confirming takes a POST from that page rather than happening when the link
 * is opened, because mail scanners open every link in incoming mail and would
 * otherwise confirm signups nobody made. The signed token is the only proof
 * that the address's owner asked; with it the signup becomes a subscription
 * with a consent record, the contact goes to CommsHQ and the welcome email
 * follows, once.
 */
export default new Action({
  name: 'SubscriberConfirmAction',
  description: 'Confirm a pending waitlist signup from the emailed link',
  method: 'POST',

  async handle(request: RequestInstance) {
    await rateLimit('email-subscribe-confirm', 20).per('minute')

    const html = wantsHtml(request)
    const token = String(request.get('token') || '').trim()
    const email = emailFromConfirmToken(token)

    if (!email) {
      return html
        ? seeOther('/subscribe/confirm?e=invalid', request)
        : Response.json({ success: false, message: 'This confirmation link is not valid' }, { status: 422 })
    }

    const locale = siteLocale(localePrefixFromRequest(request).slice(1))
    let outcome: Awaited<ReturnType<typeof confirmNewsletterSignup>>
    try {
      outcome = await confirmNewsletterSignup(email, locale)
    }
    catch (err) {
      log.error(`[SubscriberConfirmAction] failed to confirm a signup: ${err instanceof Error ? err.message : String(err)}`)
      return html
        ? seeOther(`/subscribe/confirm?token=${encodeURIComponent(token)}&e=error`, request)
        : Response.json({ success: false, message: 'Could not confirm the subscription' }, { status: 500 })
    }

    if (outcome.status === 'unknown') {
      return html
        ? seeOther('/subscribe/confirm?e=invalid', request)
        : Response.json({ success: false, message: 'This confirmation link is not valid' }, { status: 422 })
    }

    // Both run after the response, as work the router tracks: a shutdown
    // waits for them rather than dropping the welcome or the sync.
    if (outcome.status === 'confirmed') {
      const source = outcome.source
      defer(async () => {
        try {
          await syncCommsHqContact({ email, properties: { source, list: 'waitlist', status: 'subscribed' } })
        }
        catch (err) {
          log.warn(`[SubscriberConfirmAction] CommsHQ contact sync failed: ${err instanceof Error ? err.message : String(err)}`)
        }
      }, 'newsletter-commshq-sync')
      defer(async () => {
        try {
          await sendSubscriptionConfirmation({ to: email, locale })
        }
        catch (err) {
          log.error(`[SubscriberConfirmAction] welcome mail failed: ${err instanceof Error ? err.message : String(err)}`)
        }
      }, 'newsletter-welcome')
    }

    return html
      ? seeOther('/subscribed?confirmed=1', request)
      : Response.json({ success: true, status: 'subscribed' }, { status: 200 })
  },
})
