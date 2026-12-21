import { Action } from '@stacksjs/actions'

/**
 * Sets the double-submit CSRF cookie and nothing else.
 *
 * A client that is about to send a form or an unsafe request without the
 * cookie (an API client, or a page served from the edge cache, which cannot
 * carry a per-visitor Set-Cookie) asks here first. The empty, private answer
 * is what makes the router seed the cookie, so the public, cacheable endpoints
 * such as the catalog never have to.
 */
export default new Action({
  name: 'CsrfPrimeAction',
  description: 'Set the CSRF cookie for a later unsafe request',
  method: 'GET',

  async handle() {
    return new Response(null, { status: 204, headers: { 'Cache-Control': 'private, no-store' } })
  },
})
