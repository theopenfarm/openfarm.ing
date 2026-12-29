import type { SignupOutcome } from '../Support/newsletter'
import { Action } from '@stacksjs/actions'
import { log } from '@stacksjs/logging'
import { isUniqueViolation } from '@stacksjs/orm'
import { defer, rateLimit } from '@stacksjs/router'
import { sendSubscriptionConfirmRequest } from '../Mail/SubscriptionConfirmRequest'
import { publicFormSpam } from '../Support/form-spam'
import { localePrefixFromRequest, seeOther, wantsHtml } from '../Support/formResponse'
import { recordNewsletterSignup } from '../Support/newsletter'
import { siteLocale } from '../Support/translations'

const PLAIN_PATH = /^\/[\w\-/]*$/
const SOURCE_NAME = /^[a-z][a-z-]{0,39}$/

/**
 * Send a refused signup back to the form that made it: the page it was on
 * (posted as `return`, followed only when it is a plain same-site path), with
 * `s=` naming the form so only that one shows the error, and its anchor.
 */
function backTo(request: RequestInstance, outcome: 'invalid' | 'error' | 'ok'): Response {
  if (outcome === 'ok')
    return seeOther('/subscribed', request)

  const posted = String(request.get('source') || 'footer').trim()
  const source = SOURCE_NAME.test(posted) ? posted : 'footer'
  const returnPath = String(request.get('return') || '').trim()
  const page = PLAIN_PATH.test(returnPath) && !returnPath.startsWith('//') && !returnPath.startsWith('/api/') ? returnPath : '/'
  return seeOther(`${page}?e=${outcome}&s=${source}#subscribe-${source}`, request)
}

/**
 * The waitlist form. A signup is confirmed (double opt-in): this stores it as
 * pending and emails a confirmation link; SubscriberConfirmAction makes it a
 * subscription, syncs CommsHQ and sends the welcome email. Every accepted
 * address gets the same answer, so the form does not reveal who is on the
 * list.
 */
export default new Action({
  name: 'SubscriberEmailAction',
  description: 'Record a waitlist signup as pending and email a link to confirm it',
  method: 'POST',

  async handle(request: RequestInstance) {
    await rateLimit('email-subscribe', 10).per('minute')

    // Honeypot: bots filling the hidden website field get a silent ok and nothing is stored.
    if (publicFormSpam(key => request.get(key))) {
      if (wantsHtml(request))
        return backTo(request, 'ok')

      return Response.json({ success: true, status: 'pending' }, { status: 200 })
    }

    const email = String(request.get('email') || '').trim().toLowerCase()
    const source = String(request.get('source') || 'homepage').trim()

    if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      if (wantsHtml(request))
        return backTo(request, 'invalid')

      return Response.json({ success: false, message: 'A valid email is required' }, { status: 422 })
    }

    let outcome: SignupOutcome
    try {
      outcome = await recordNewsletterSignup(email, SOURCE_NAME.test(source) ? source : 'homepage')
    }
    catch (err) {
      // Two signups for one address at once: the other one is sending the request.
      if (isUniqueViolation(err)) {
        outcome = 'quiet'
      }
      else {
        log.error(`[SubscriberEmailAction] failed to record subscription: ${err instanceof Error ? err.message : String(err)}`)
        if (wantsHtml(request))
          return backTo(request, 'error')
        return Response.json({ success: false, message: 'Could not save subscription' }, { status: 500 })
      }
    }

    // Sent after the response, as work the router tracks: a shutdown waits
    // for it rather than dropping the mail.
    if (outcome === 'request') {
      const locale = siteLocale(localePrefixFromRequest(request).slice(1))
      defer(async () => {
        try {
          await sendSubscriptionConfirmRequest({ to: email, locale })
        }
        catch (err) {
          log.error(`[SubscriberEmailAction] confirmation request failed: ${err instanceof Error ? err.message : String(err)}`)
        }
      }, 'newsletter-confirm-request')
    }

    if (wantsHtml(request))
      return backTo(request, 'ok')

    return Response.json({ success: true, status: 'pending' }, { status: 200 })
  },
})
