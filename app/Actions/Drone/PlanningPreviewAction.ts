import { Action } from '@stacksjs/actions'
import { Auth } from '@stacksjs/auth'
import { log } from '@stacksjs/logging'
import { planningFieldRevision } from '../../Support/drone/planning-fields'
import { currentPlanningSession, planningResponseHeaders } from '../../Support/drone/planning-session'
import { declarationLimit, parsePlanningDeclaration } from '../../Support/drone/planning-wire'
import { planWithDroneWorker } from '../../Support/drone/planning-worker'
import { holdingId } from '../../Support/farmer-ownership'

const activePrincipals = new Set<number>()
const headers = planningResponseHeaders

class DeclarationBodyError extends Error {
  constructor(readonly status: 400 | 413 | 415) {
    super('invalid-declaration-body')
  }
}

function refusal(status: number, code: string, extraHeaders?: Record<string, string>) {
  return Response.json({ error: code }, { status, headers: extraHeaders ? { ...headers, ...extraHeaders } : headers })
}

async function readDeclaration(request: Pick<RequestInstance, 'headers' | 'body'>, signal: AbortSignal): Promise<string> {
  if (request.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() !== 'application/json')
    throw new DeclarationBodyError(415)
  const declared = request.headers.get('content-length')
  if (declared !== null) {
    if (!/^\d+$/.test(declared))
      throw new DeclarationBodyError(400)
    if (Number(declared) > declarationLimit)
      throw new DeclarationBodyError(413)
  }
  if (!request.body)
    throw new DeclarationBodyError(400)

  const reader = request.body.getReader()
  let finished = false
  const cancel = () => { void reader.cancel().catch(() => {}) }
  signal.addEventListener('abort', cancel, { once: true })
  try {
    signal.throwIfAborted()
    const bytes = new Uint8Array(declarationLimit)
    let length = 0
    while (true) {
      const chunk = await reader.read()
      signal.throwIfAborted()
      if (chunk.done) {
        finished = true
        break
      }
      if (chunk.value.byteLength > declarationLimit - length)
        throw new DeclarationBodyError(413)
      bytes.set(chunk.value, length)
      length += chunk.value.byteLength
    }
    if (!length || (declared !== null && Number(declared) !== length))
      throw new DeclarationBodyError(400)
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes.subarray(0, length))
  }
  finally {
    signal.removeEventListener('abort', cancel)
    if (!finished)
      await reader.cancel().catch(() => {})
    reader.releaseLock()
  }
}

export default new Action({
  name: 'DronePlanningPreviewAction',
  description: 'Preview an explicit metric field declaration for a current farmer session',
  method: 'POST',
  async handle(request) {
    let principal: number | null = null
    let acquired = false
    try {
      // This cookie-only action requires the native CSRF check, including when a caller supplies a bearer header.
      const session = await currentPlanningSession(request)
      if (!session)
        return refusal(401, 'farmer-session-required')
      const { token } = session
      principal = session.principal

      const signal = AbortSignal.any([request.signal, AbortSignal.timeout(12_000)])
      let text: string, declaration: ReturnType<typeof parsePlanningDeclaration>
      try {
        text = await readDeclaration(request, signal)
        declaration = parsePlanningDeclaration(text)
      }
      catch (error) {
        if (signal.aborted)
          return refusal(408, 'preview-cancelled')
        return refusal(error instanceof DeclarationBodyError ? error.status : 400, 'invalid-declaration')
      }

      if (activePrincipals.size >= 4 || activePrincipals.has(principal))
        return refusal(429, 'preview-busy', { 'Retry-After': '2' })
      activePrincipals.add(principal)
      acquired = true

      const { farmId, fieldId } = declaration.context
      const before = await planningFieldRevision(principal, farmId, fieldId)
      if (!before)
        return refusal(404, 'field-unavailable')
      const result = await planWithDroneWorker(text, declaration, signal)
      if (signal.aborted || result.status === 'timed-out')
        return refusal(408, 'preview-cancelled')

      // Re-read both the session and the joined live row before allowing a delayed result to leave the server.
      const currentPrincipal = holdingId((await Auth.getUserFromToken(token))?.id)
      if (currentPrincipal !== principal)
        return refusal(401, 'farmer-session-required')
      if (before !== await planningFieldRevision(principal, farmId, fieldId))
        return refusal(404, 'field-unavailable')
      if (signal.aborted)
        return refusal(408, 'preview-cancelled')
      if (result.status !== 'planned')
        return result.status === 'rejected' ? refusal(422, 'planner-refused-declaration') : refusal(503, 'planner-unavailable')

      return Response.json({ data: result.preview, worker: result.worker }, { headers })
    }
    catch {
      log.warn('Drone planning preview request failed')
      return refusal(503, 'planner-unavailable')
    }
    finally {
      if (acquired && principal !== null)
        activePrincipals.delete(principal)
    }
  },
})
