import { Auth } from '@stacksjs/auth'
import { HttpError } from '@stacksjs/error-handling'
import { Middleware } from '@stacksjs/router'
import { holdingId, ownedFarmIds } from '../Support/farmer-ownership'

function parseUrlSafely(rawUrl: string): URL | null {
  try {
    return new URL(rawUrl)
  }
  catch {
    try {
      return new URL(rawUrl, 'https://openfarm.ing')
    }
    catch {
      return null
    }
  }
}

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
      throw new HttpError(403, 'This account has no holding yet. Create one on the dashboard first.')

    const url = typeof request.url === 'string' ? parseUrlSafely(request.url) : null
    if (url) {
      const selectors = [
        ...url.searchParams.getAll('farm'),
        ...url.searchParams.getAll('farm_id'),
        ...url.searchParams.getAll('farmId'),
      ]
      const distinct = new Set(selectors.map(v => String(holdingId(v) ?? v)))
      if (distinct.size > 1)
        throw new HttpError(403, 'Choose one owned holding.')
      for (const value of selectors)
        requireOwnedHolding(value, ids)
    }

    if (request.method !== 'GET' && request.method !== 'HEAD') {
      const contentType = request.headers?.get?.('content-type')?.toLowerCase() ?? ''
      const isJsonCt = contentType.includes('application/json') || contentType.includes('+json')
      const isFormCt = contentType.includes('application/x-www-form-urlencoded') || contentType.includes('multipart/form-data')
      const isApiPath = Boolean(url && url.pathname.startsWith('/api/'))

      let payload: unknown = null
      if (isJsonCt) {
        const preParsed = (request as { jsonBody?: unknown }).jsonBody
        payload = preParsed !== undefined
          ? preParsed
          : (typeof request.clone === 'function' ? await request.clone().json().catch(() => null) : null)
      }
      else if (isFormCt) {
        payload = typeof (request as { all?: () => unknown }).all === 'function'
          ? (request as { all: () => unknown }).all()
          : (request as { formBody?: unknown }).formBody
      }
      else {
        // Reject unexpected Content-Type carrying a body on mutating API routes so JSON cannot be smuggled under text/plain.
        const rawText = typeof request.clone === 'function' ? await request.clone().text().catch(() => '') : ''
        if (isApiPath && rawText.trim().length > 0) {
          throw new HttpError(415, 'Unsupported Content-Type; send application/json or form data.')
        }
        const preParsed = (request as { jsonBody?: unknown }).jsonBody
        if (preParsed !== undefined) {
          payload = preParsed
        }
        else if (rawText.trim().startsWith('{') || rawText.trim().startsWith('[')) {
          try {
            payload = JSON.parse(rawText)
          }
          catch {
            throw new HttpError(400, 'The request body is not valid JSON.')
          }
        }
        else {
          payload = typeof (request as { all?: () => unknown }).all === 'function'
            ? (request as { all: () => unknown }).all()
            : (request as { formBody?: unknown }).formBody
        }
      }

      if (payload !== null && payload !== undefined) {
        validateNestedFarmSelectors(payload, ids)
      }
    }
  },
})

function validateNestedFarmSelectors(node: unknown, ids: number[], depth = 0, seen = new WeakSet<object>()): void {
  if (!node || typeof node !== 'object' || depth > 8)
    return
  if (seen.has(node))
    return
  seen.add(node)

  if (Array.isArray(node)) {
    for (const item of node.slice(0, 200))
      validateNestedFarmSelectors(item, ids, depth + 1, seen)
    return
  }

  const rec = node as Record<string, unknown>
  for (const key of Object.keys(rec)) {
    const val = rec[key]
    if ((key === 'farm_id' || key === 'farmId' || key === 'farm') && val !== undefined && val !== null && val !== '') {
      requireOwnedHolding(val, ids)
    }
    if (val && typeof val === 'object') {
      validateNestedFarmSelectors(val, ids, depth + 1, seen)
    }
  }
}

function requireOwnedHolding(value: unknown, ids: number[]): void {
  const id = holdingId(value)
  if (id === null || !ids.includes(id))
    throw new HttpError(403, 'Choose an owned holding.')
}
