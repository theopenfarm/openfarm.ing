import { Action } from '@stacksjs/actions'
import { log } from '@stacksjs/logging'
import { rateLimit } from '@stacksjs/router'
import DemoRequest from '../../Models/DemoRequest'
import { seeOther, wantsHtml } from '../../Support/formResponse'

const MAX_HECTARES = 1_000_000

/**
 * `POST /api/demo-requests`
 *
 * Narrow public enquiry endpoint: per-IP rate limit, strict validation before
 * storage, no silent email truncation, and no schema leakage.
 */
export default new Action({
  name: 'DemoRequestAction',
  description: 'Record a field-visit enquiry from the public site',
  method: 'POST',

  async handle(request: RequestInstance) {
    await rateLimit('demo-request', 5).per('minute')

    const name = String(request.get('name') || '').trim()
    const email = String(request.get('email') || '').trim().toLowerCase()
    const html = wantsHtml(request)

    if (name.length < 2) {
      return html
        ? seeOther('/contact?e=name#book', request)
        : Response.json({ success: false, message: 'Please give us a name we can use.' }, { status: 422 })
    }

    if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return html
        ? seeOther('/contact?e=email#book', request)
        : Response.json({ success: false, message: 'That email address does not look right.' }, { status: 422 })
    }

    const rawHectares = String(request.get('hectares') || '').trim()
    const hectares = rawHectares === '' ? null : Number(rawHectares)
    if (hectares !== null && (!Number.isFinite(hectares) || hectares < 0 || hectares > MAX_HECTARES)) {
      return html
        ? seeOther('/contact?e=error#book', request)
        : Response.json({ success: false, message: 'Hectares must be a valid non-negative number.' }, { status: 422 })
    }

    try {
      await DemoRequest.create({
        name: name.slice(0, 160),
        email,
        farm_name: String(request.get('farm_name') || '').trim().slice(0, 200),
        segment: String(request.get('segment') || '').trim().slice(0, 80),
        ...(hectares !== null ? { hectares } : {}),
        message: String(request.get('message') || '').trim().slice(0, 2000),
        status: 'new',
        source: String(request.get('source') || 'contact').trim().slice(0, 160),
      })
    }
    catch (error) {
      log.error(`[DemoRequestAction] could not record enquiry: ${error instanceof Error ? error.message : String(error)}`)
      return html
        ? seeOther('/contact?e=error#book', request)
        : Response.json({ success: false, message: 'We could not record that. Try again, or email hello@openfarm.ing.' }, { status: 500 })
    }

    return html
      ? seeOther('/booked', request)
      : Response.json({ success: true, message: 'Booked. We will be in touch within two working days.' }, { status: 201 })
  },
})
