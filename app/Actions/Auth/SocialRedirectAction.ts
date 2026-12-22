import { Action } from '@stacksjs/actions'
import { rateLimit } from '@stacksjs/router'
import { localePrefixFromRequest, seeOther, signInTarget } from '../../Support/formResponse'
import { localeCookie, nextCookie, nonceCookie, pkceCookie, providerFor, stateCookie, supportedProvider } from '../../Support/social'
import { siteLocale } from '../../Support/translations'

/**
 * Start a Google or Apple sign-in.
 *
 * Sets a short-lived, httpOnly `state` cookie for both providers, PKCE
 * verifier for Google, and an OIDC `nonce` cookie for Apple so replay attacks
 * against Apple's `id_token` are rejected on callback.
 */
export default new Action({
  name: 'SocialRedirectAction',
  description: 'Send a farmer to Google or Apple to sign in',
  method: 'GET',

  async handle(request: RequestInstance) {
    await rateLimit('social-redirect', 30).per('minute')

    const name = supportedProvider(String(request.getParam('provider') ?? ''))
    if (!name)
      return seeOther('/login?e=failed', request)

    const provider = providerFor(name)
    if (!provider)
      return seeOther('/login?e=unavailable', request)

    const state = crypto.randomUUID()
    const headers = new Headers({
      'Cache-Control': 'private, no-store',
    })

    if (name === 'google')
      provider.enablePKCE()

    let nonce: string | null = null
    if (name === 'apple') {
      nonce = crypto.randomUUID()
      provider.with({ nonce })
    }

    const url = await provider.withState(state).getAuthUrl()
    if (name === 'google') {
      const verifier = provider.getPkceVerifier()
      if (verifier)
        headers.append('Set-Cookie', pkceCookie(name, verifier))
    }
    if (name === 'apple' && nonce)
      headers.append('Set-Cookie', nonceCookie(name, nonce))

    headers.set('Location', url)
    headers.append('Set-Cookie', stateCookie(name, state))
    headers.append('Set-Cookie', nextCookie(name, signInTarget(request.get('next'))))
    headers.append('Set-Cookie', localeCookie(name, siteLocale(localePrefixFromRequest(request).slice(1))))

    return new Response(null, {
      status: 303,
      headers,
    })
  },
})
