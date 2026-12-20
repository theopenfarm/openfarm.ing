import { Action } from '@stacksjs/actions'
import { log } from '@stacksjs/logging'
import { rateLimit } from '@stacksjs/router'
import DemoRequest from '../../Models/DemoRequest'
import { syncCommsHqContact } from '../../Support/commshq'
import { allUseCases } from '../../Support/catalog'
import type { EnquiryRefusal } from '../../Support/enquiry'
import { validateEnquiry } from '../../Support/enquiry'
import { localizedLocation, seeOther, wantsHtml } from '../../Support/formResponse'

/** The JSON caller's explanation; the contact page shows its own, translated. */
const REFUSALS: Record<EnquiryRefusal, string> = {
  name: 'Please give us a name we can use.',
  email: 'That email address does not look right.',
  hectares: 'Hectares must be a number from 0 to 1,000,000.',
  segment: 'Pick your operation from the list, or choose "Something else".',
}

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

    const html = wantsHtml(request)

    // Honeypot: bots filling the hidden website field get a silent ok without storing.
    if (String(request.get('website') || '').trim()) {
      return html
        ? seeOther('/booked', request)
        : Response.json({ success: true, message: 'Registered. We will reach out as early access opens in your region.', redirect: localizedLocation('/booked', request) }, { status: 201 })
    }

    const checked = validateEnquiry(key => request.get(key), (await allUseCases()).map(useCase => useCase.slug))
    if (!checked.ok) {
      return html
        ? seeOther(`/contact?e=${checked.code}#book`, request)
        : Response.json({ success: false, code: checked.code, message: REFUSALS[checked.code] }, { status: 422 })
    }
    const { name, email, farmName, segment, hectares, message, source } = checked.value

    try {
      await DemoRequest.create({
        name,
        email,
        farm_name: farmName,
        segment,
        ...(hectares !== null ? { hectares } : {}),
        message,
        status: 'new',
        source,
      })
    }
    catch (error) {
      log.error(`[DemoRequestAction] could not record enquiry: ${error instanceof Error ? error.message : String(error)}`)
      return html
        ? seeOther('/contact?e=error#book', request)
        : Response.json({ success: false, code: 'error', message: 'We could not record that. Try again, or email hello@openfarm.ing.' }, { status: 500 })
    }

    const [firstName, ...restName] = name.split(/\s+/)
    syncCommsHqContact({
      email,
      ...(firstName ? { firstName } : {}),
      ...(restName.length > 0 ? { lastName: restName.join(' ') } : {}),
      properties: {
        source,
        list: 'early-access',
        ...(farmName ? { farm_name: farmName } : {}),
        ...(segment ? { segment } : {}),
        ...(hectares !== null ? { hectares } : {}),
      },
    }).catch((error: unknown) => {
      log.warn(`[DemoRequestAction] CommsHQ contact sync failed: ${error instanceof Error ? error.message : String(error)}`)
    })

    return html
      ? seeOther('/booked', request)
      : Response.json({ success: true, message: 'Registered. We will reach out as early access opens in your region.', redirect: localizedLocation('/booked', request) }, { status: 201 })
  },
})
