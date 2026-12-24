/**
 * Sends a form without leaving the page, so a refused submission keeps
 * everything the farmer typed.
 *
 * The form is posted exactly as the browser would post it. The action answers
 * with its usual redirect, and the page it leads to says how it went: a page
 * carrying a `data-form-notice` is a refusal, and its text (already in the
 * visitor's language) is shown inside the form, which stays as it was. Any
 * other page is where the visitor was headed, so the browser goes there.
 *
 * Without JavaScript the same form posts normally. Nothing typed is put in a
 * URL or in storage. A form opts in by including `partials/form-refusal.stx`,
 * where the reason appears, on a page that calls `mountKeptForms`.
 */

/** Mark the fields the refusal page marked, and none it did not. */
function copyInvalidMarks(form: HTMLFormElement, answer: Document | null): HTMLElement | null {
  const action = form.getAttribute('action')
  const answered = Array.from(answer?.querySelectorAll('form') ?? []).find(candidate => candidate.getAttribute('action') === action)
  const invalid = new Set(Array.from(answered?.querySelectorAll('[aria-invalid="true"]') ?? []).map(field => field.getAttribute('name')))
  let first: HTMLElement | null = null
  for (const field of Array.from(form.querySelectorAll<HTMLElement>('[name]'))) {
    if (!invalid.has(field.getAttribute('name'))) {
      field.removeAttribute('aria-invalid')
      continue
    }
    field.setAttribute('aria-invalid', 'true')
    first ??= field
  }
  return first
}

function isSignInPage(address: string): boolean {
  return /^https?:\/\/[^/]+\/(?:[a-z]{2}\/)?login(?:\?|$)/.test(address)
}

/** The sign-in page with good news on it (`?ok=`), as a finished sign-up gives. */
function isSignInNotice(address: string): boolean {
  return isSignInPage(address) && new URL(address).searchParams.has('ok')
}

async function submitKeepingValues(form: HTMLFormElement, refusal: HTMLElement): Promise<void> {
  if (form.getAttribute('aria-busy') === 'true')
    return

  form.setAttribute('aria-busy', 'true')
  refusal.hidden = true
  let answer: Document | null = null
  let reason = refusal.dataset.unsent ?? ''
  try {
    const response = await fetch(form.action, {
      method: 'POST',
      headers: { Accept: 'text/html' },
      body: new FormData(form),
      credentials: 'same-origin',
    })
    // The session ended while the form was being filled in.
    const signedOut = response.status === 401 || (isSignInPage(response.url) && !isSignInNotice(response.url) && !isSignInPage(globalThis.location.href))
    if (signedOut) {
      reason = refusal.dataset.signedOut ?? ''
    }
    else if (response.ok) {
      const page = new DOMParser().parseFromString(await response.text(), 'text/html')
      const notice = page.querySelector('[data-form-notice]')?.textContent?.trim()
      if (notice) {
        answer = page
        reason = notice
      }
      else {
        globalThis.location.assign(response.url)
        return
      }
    }
    else if (response.status === 429) {
      reason = refusal.dataset.tooMany ?? reason
    }
    else if (response.status < 500) {
      reason = refusal.dataset.refused ?? reason
    }
  }
  catch {
    // Nothing answered; `reason` still says it was not sent.
  }

  // A notice from an earlier attempt without JavaScript no longer applies.
  for (const stale of Array.from(document.querySelectorAll<HTMLElement>('[data-form-notice]')))
    stale.hidden = true
  const field = copyInvalidMarks(form, answer)
  refusal.textContent = reason
  refusal.hidden = false
  form.removeAttribute('aria-busy')
  ;(field ?? refusal).focus()
}

/** Take over the page's forms that keep what was typed. Returns how to let go of them. */
export function mountKeptForms(): () => void {
  const cleanups: (() => void)[] = []
  for (const refusal of Array.from(document.querySelectorAll<HTMLElement>('form [data-form-refusal]'))) {
    const form = refusal.closest('form')!
    const send = (event: Event): void => {
      if (event.defaultPrevented)
        return
      event.preventDefault()
      void submitKeepingValues(form, refusal)
    }
    form.addEventListener('submit', send)
    cleanups.push(() => form.removeEventListener('submit', send))
  }
  return () => cleanups.forEach(cleanup => cleanup())
}
