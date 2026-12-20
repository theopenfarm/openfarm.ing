import { Action } from '@stacksjs/actions'
import Subscriber from '@stacksjs/defaults/app/Models/Subscriber.ts'
import SubscriberEmail from '@stacksjs/defaults/app/Models/SubscriberEmail.ts'
import { log } from '@stacksjs/logging'
import { isUniqueViolation, transaction } from '@stacksjs/orm'
import { rateLimit } from '@stacksjs/router'
import { sendSubscriptionConfirmation } from '../Mail/SubscriptionConfirmation'
import { syncCommsHqContact } from '../Support/commshq'
import { localePrefixFromRequest, seeOther, wantsHtml } from '../Support/formResponse'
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

export default new Action({
  name: 'SubscriberEmailAction',
  description: 'Save waitlist emails, sync CommsHQ audience contacts, and send confirmation email',
  method: 'POST',

  async handle(request: RequestInstance) {
    await rateLimit('email-subscribe', 10).per('minute')

    // Honeypot: bots filling the hidden website field get a silent ok and nothing is stored.
    if (String(request.get('website') || '').trim()) {
      if (wantsHtml(request))
        return backTo(request, 'ok')

      return Response.json({ success: true, status: 'subscribed' }, { status: 200 })
    }

    const email = String(request.get('email') || '').trim().toLowerCase()
    const source = String(request.get('source') || 'homepage').trim().slice(0, 80)

    if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      if (wantsHtml(request))
        return backTo(request, 'invalid')

      return Response.json({ success: false, message: 'A valid email is required' }, { status: 422 })
    }

    const existingSubscriber = await Subscriber.where('email', email).first()
    if (existingSubscriber) {
      if (wantsHtml(request))
        return backTo(request, 'ok')

      return Response.json({ success: true, status: 'subscribed' }, { status: 200 })
    }

    let subscriber: any
    try {
      subscriber = await transaction(async () => {
        const created = await Subscriber.create({ email, status: 'subscribed', source })
        await SubscriberEmail.create({ email, source })
        return created
      })
    }
    catch (err) {
      if (isUniqueViolation(err)) {
        if (wantsHtml(request))
          return backTo(request, 'ok')

        return Response.json({ success: true, status: 'subscribed' }, { status: 200 })
      }
      log.error(`[SubscriberEmailAction] failed to record subscription: ${err instanceof Error ? err.message : String(err)}`)
      if (wantsHtml(request))
        return backTo(request, 'error')
      return Response.json({ success: false, message: 'Could not save subscription' }, { status: 500 })
    }

    syncCommsHqContact({
      email,
      properties: { source, list: 'waitlist' },
    }).catch((err: unknown) => {
      log.warn(`[SubscriberEmailAction] CommsHQ contact sync failed: ${err instanceof Error ? err.message : String(err)}`)
    })

    const uuid = String(subscriber?.uuid ?? '').trim()
    if (uuid) {
      sendSubscriptionConfirmation({
        to: email,
        subscriberUuid: uuid,
        locale: siteLocale(localePrefixFromRequest(request).slice(1)),
      }).catch((err: unknown) => {
        log.error(`[SubscriberEmailAction] confirmation mail failed: ${err instanceof Error ? err.message : String(err)}`)
      })
    }

    if (wantsHtml(request))
      return backTo(request, 'ok')

    return Response.json({ success: true, status: 'subscribed' }, { status: 200 })
  },
})
