import { randomUUID } from 'node:crypto'
import { Middleware } from '@stacksjs/router'

const SAFE_REQUEST_ID_RE = /^[a-zA-Z0-9._-]{8,64}$/

export function resolveSafeRequestId(headers?: Headers | null): string {
  const raw = headers?.get?.('x-request-id') ?? headers?.get?.('x-correlation-id') ?? ''
  const clean = raw.trim()
  return SAFE_REQUEST_ID_RE.test(clean) ? clean : randomUUID()
}

/**
 * Attaches a validated, log-injection-safe correlation ID onto every request
 * so structured logs and error reports trace cleanly across edge and API tiers.
 */
export default new Middleware({
  name: 'RequestCorrelation',
  priority: 1,

  handle(request) {
    const reqId = resolveSafeRequestId((request as unknown as { headers?: Headers | null }).headers)
    ;(request as unknown as Record<string, unknown>).requestId = reqId
  },
})
