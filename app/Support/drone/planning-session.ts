import { Auth, authCookieName } from '@stacksjs/auth'
import { holdingId } from '../farmer-ownership'

export const planningResponseHeaders = { 'Cache-Control': 'private, no-store', Vary: 'Cookie' }

export async function currentPlanningSession(request: Pick<RequestInstance, 'headers' | 'cookies'>) {
  if (request.headers.has('authorization'))
    return null
  const token = request.cookies?.get(authCookieName())
  if (typeof token !== 'string' || !token)
    return null
  const principal = holdingId((await Auth.getUserFromToken(token))?.id)
  return principal ? { principal, token } : null
}
