import { Action } from '@stacksjs/actions'
import Subscriber from '@stacksjs/defaults/app/Models/Subscriber.ts'
import SubscriberEmail from '@stacksjs/defaults/app/Models/SubscriberEmail.ts'
import { log } from '@stacksjs/logging'
import { isUniqueViolation, transaction } from '@stacksjs/orm'
import { rateLimit } from '@stacksjs/router'
import { sendSubscriptionConfirmation } from '../Mail/SubscriptionConfirmation'
import { seeOther, wantsHtml } from '../Support/formResponse'

function backTo(request: RequestInstance, outcome: 'invalid' | 'error' | 'ok'): Response {
  const source = String(request.get('source') || 'footer')
  if (outcome === 'invalid' || outcome === 'error') {
    const code = outcome === 'invalid' ? 'invalid' : 'error'
    if (source === 'field-report')
      return seeOther(`/field-report?e=${code}#subscribe-field-report`, request)
    if (source === 'booked')
      return seeOther(`/booked?e=${code}#subscribe-booked`, request)
    return seeOther(`/?e=${code}#subscribe-footer`, request)
  }

  return seeOther('/subscribed', request)
}

export default new Action({
  name: 'SubscriberEmailAction',
  description: 'Save emails from subscribe page and send confirmation email',
  method: 'POST',

  async handle(request: RequestInstance) {
    await rateLimit('email-subscribe', 10).per('minute')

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

    const uuid = String(subscriber?.uuid ?? '').trim()
    if (uuid) {
      sendSubscriptionConfirmation({
        to: email,
        subscriberUuid: uuid,
      }).catch((err: unknown) => {
        log.error(`[SubscriberEmailAction] confirmation mail failed: ${err instanceof Error ? err.message : String(err)}`)
      })
    }

    if (wantsHtml(request))
      return backTo(request, 'ok')

    return Response.json({ success: true, status: 'subscribed' }, { status: 200 })
  },
})
