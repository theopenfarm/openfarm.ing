import { Action } from '@stacksjs/actions'
import FrameworkUnsubscribeAction from '@stacksjs/defaults/app/Actions/UnsubscribeAction.ts'
import { log } from '@stacksjs/logging'
import { emailFromDigestToken, unsubscribeDigest } from '../Support/account-preferences'
import { syncCommsHqContact } from '../Support/commshq'
import { seeOther, wantsHtml } from '../Support/formResponse'
import { emailFromUnsubscribeToken, unsubscribeNewsletter } from '../Support/newsletter'

/** The framework's per-list and per-subscriber tokens are bare UUIDs. */
const FRAMEWORK_TOKEN = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i

/**
 * `/api/email/unsubscribe`, overriding the framework's action of the same name.
 *
 * Newsletter mail carries a token signed for the address (see
 * app/Support/newsletter.ts), in two links: one to `/unsubscribe`, a page in
 * the reader's language with a button that posts here, and the RFC 8058
 * List-Unsubscribe target, which a mail client POSTs to from its own
 * unsubscribe button. A GET is sent on to the page and changes nothing, so a
 * mail scanner opening the link unsubscribes nobody.
 *
 * The weekly digest's links work the same way under their own scope (see
 * app/Support/account-preferences.ts) and only stop the digest.
 *
 * A bare UUID is one of the framework's own tokens, from a campaign sent from
 * the dashboard, and goes to the framework's action as before.
 */
export default new Action({
  name: 'UnsubscribeAction',
  description: 'Unsubscribe an address from the waitlist and field notes with a signed link',
  method: 'POST',

  async handle(request: RequestInstance) {
    const token = String(request.get('token') ?? '').trim()

    if (FRAMEWORK_TOKEN.test(token))
      return await FrameworkUnsubscribeAction.handle(request as Parameters<typeof FrameworkUnsubscribeAction.handle>[0])

    const method = String((request as { method?: string }).method ?? 'GET').toUpperCase()
    if (method !== 'POST')
      return seeOther(`/unsubscribe?token=${encodeURIComponent(token)}`, request)

    const html = wantsHtml(request)
    const digestEmail = emailFromDigestToken(token)
    const email = digestEmail ?? emailFromUnsubscribeToken(token)
    if (!email) {
      return html
        ? seeOther('/unsubscribe?e=invalid', request)
        : new Response('This unsubscribe link is not valid.', { status: 400, headers: { 'Content-Type': 'text/plain; charset=utf-8' } })
    }

    try {
      if (digestEmail)
        await unsubscribeDigest(digestEmail)
      else if (await unsubscribeNewsletter(email) === 'unsubscribed') {
        syncCommsHqContact({
          email,
          properties: { list: 'waitlist', status: 'unsubscribed' },
        }).catch((err: unknown) => {
          log.warn(`[UnsubscribeAction] CommsHQ contact sync failed: ${err instanceof Error ? err.message : String(err)}`)
        })
      }
    }
    catch (err) {
      log.error(`[UnsubscribeAction] failed to unsubscribe an address: ${err instanceof Error ? err.message : String(err)}`)
      return html
        ? seeOther(`/unsubscribe?token=${encodeURIComponent(token)}&e=error`, request)
        : new Response('Could not unsubscribe just now.', { status: 500, headers: { 'Content-Type': 'text/plain; charset=utf-8' } })
    }

    return html
      ? seeOther(`/unsubscribe?done=${digestEmail ? 'digest' : '1'}`, request)
      : new Response('Unsubscribed.', { status: 200, headers: { 'Content-Type': 'text/plain; charset=utf-8' } })
  },
})
