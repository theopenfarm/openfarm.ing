/**
 * Sends the contact page's field-visit enquiry without leaving the page, so a
 * refused submission keeps everything the farmer typed.
 *
 * Without JavaScript the form still posts and the action redirects back with
 * `?e=<code>`, which `contact.stx` reads on the server. With it, the action
 * answers JSON carrying the same code, and the page shows the same translated
 * message beside the form. Nothing the farmer typed is put in a URL or in
 * storage.
 */

/** The codes `DemoRequestAction` refuses with, plus `error` for anything else. */
export type EnquiryOutcome = 'name' | 'email' | 'hectares' | 'segment' | 'error'

const FIELD_FOR: Partial<Record<EnquiryOutcome, string>> = {
  name: 'name',
  email: 'email',
  hectares: 'hectares',
  segment: 'segment',
}

const KNOWN = new Set<EnquiryOutcome>(['name', 'email', 'hectares', 'segment', 'error'])

function markInvalid(form: HTMLFormElement, outcome: EnquiryOutcome | null): void {
  for (const control of Array.from(form.elements)) {
    if (control instanceof HTMLElement && control.hasAttribute('data-enquiry-field'))
      control.removeAttribute('aria-invalid')
  }
  const name = outcome ? FIELD_FOR[outcome] : undefined
  if (!name)
    return
  const field = form.elements.namedItem(name)
  if (field instanceof HTMLElement) {
    field.setAttribute('aria-invalid', 'true')
    field.focus()
  }
}

/**
 * Post the form and either move on to the confirmation page or return the
 * refusal code for the page to explain. Messages rendered by the server for
 * an earlier, script-less attempt are hidden, since this answer replaces them.
 */
export async function submitEnquiryForm(form: HTMLFormElement | null): Promise<EnquiryOutcome | null> {
  if (!form)
    return 'error'

  for (const notice of Array.from(form.parentElement?.querySelectorAll<HTMLElement>('[data-enquiry-server-notice]') ?? []))
    notice.hidden = true

  let outcome: EnquiryOutcome = 'error'
  try {
    const response = await fetch(form.action, {
      method: 'POST',
      headers: { Accept: 'application/json' },
      body: new FormData(form),
      credentials: 'same-origin',
    })
    const body = await response.json().catch(() => null) as { success?: boolean, code?: string, redirect?: string } | null
    if (response.ok && body?.success) {
      const next = typeof body.redirect === 'string' && body.redirect.startsWith('/') && !body.redirect.startsWith('//')
        ? body.redirect
        : '/booked'
      globalThis.location.assign(next)
      return null
    }
    if (body?.code && KNOWN.has(body.code as EnquiryOutcome))
      outcome = body.code as EnquiryOutcome
  }
  catch {
    outcome = 'error'
  }

  markInvalid(form, outcome)
  return outcome
}
