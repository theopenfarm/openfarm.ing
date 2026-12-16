import { Auth } from '@stacksjs/auth'
import { HttpError } from '@stacksjs/error-handling'
import { Middleware } from '@stacksjs/router'
import { holdingId, ownedFarmIds } from '../Support/farmer-ownership'

/** Check holding eligibility. Native model ownership confines the actual rows. */
export default new Middleware({
  name: 'FarmScope',
  priority: 2,

  async handle(request) {
    const user = await Auth.user()
    if (!user?.id)
      throw new HttpError(401, 'Unauthorized.')

    const ids = await ownedFarmIds(user)
    if (ids.length === 0)
      throw new HttpError(403, 'This account has no holding yet. Book a field visit to get started.')

    const url = new URL(request.url)
    const selectors = [...url.searchParams.getAll('farm_id'), ...url.searchParams.getAll('farmId')]
    if (selectors.length > 1)
      throw new HttpError(403, 'Choose one owned holding.')
    for (const value of selectors)
      requireOwnedHolding(value, ids)

    if (request.method !== 'GET' && request.method !== 'HEAD') {
      const contentType = request.headers.get('content-type')?.toLowerCase() ?? ''
      let body: Record<string, unknown> | null = null

      if (contentType.includes('application/json')) {
        const preParsed = (request as { jsonBody?: unknown }).jsonBody
        const parsed: unknown = preParsed !== undefined
          ? preParsed
          : (typeof request.clone === 'function' ? await request.clone().json().catch(() => null) : null)
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed))
          body = parsed as Record<string, unknown>
      }
      else {
        const all = typeof (request as { all?: () => unknown }).all === 'function'
          ? (request as { all: () => unknown }).all()
          : (request as { formBody?: unknown }).formBody
        if (all && typeof all === 'object' && !Array.isArray(all))
          body = all as Record<string, unknown>
      }

      if (body) {
        if ('farm_id' in body && body.farm_id !== undefined && body.farm_id !== '')
          requireOwnedHolding(body.farm_id, ids)
        if ('farmId' in body && body.farmId !== undefined && body.farmId !== '')
          requireOwnedHolding(body.farmId, ids)
      }
    }
  },
})

function requireOwnedHolding(value: unknown, ids: number[]): void {
  const id = holdingId(value)
  if (id === null || !ids.includes(id))
    throw new HttpError(403, 'Choose an owned holding.')
}
