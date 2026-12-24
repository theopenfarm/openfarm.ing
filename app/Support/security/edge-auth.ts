import { createHash, createHmac } from 'node:crypto'
import process from 'node:process'
import { env } from '@stacksjs/env'
import { holdingId } from '../farmer-ownership'
import { resolveApiKeyAccess } from '../session'
import { readIdempotencyKey } from '../notifications/dispatcher'
import { opsKvDelete, opsKvGet, opsKvSetIfAbsent } from '../sqlite-kv'
import { verifySensorIngestSignatureDetailed } from './privacy'

const NS_EDGE_HMAC_REPLAY = 'edge_hmac_replay'
const EDGE_HMAC_MAX_SKEW_SECONDS = 300
/** How long a signed request is remembered: a signature may be dated up to the allowed skew ahead. */
export const EDGE_REPLAY_SECONDS = EDGE_HMAC_MAX_SKEW_SECONDS * 2
const PRIVATE_JSON = { 'Cache-Control': 'private, no-store', 'Vary': 'Authorization, Cookie' }

export type EdgeAuthResult =
  | { kind: 'edge', farmId: number, payload: Record<string, unknown> | null, headers: Record<string, string>, forget: () => void }
  | { kind: 'none' }
  | { kind: 'refused', response: Response }

/**
 * Authenticate a request from an edge dock: an `edge:ingest` API key, or a
 * body signed with the holding's key derived from SECURITY_EDGE_WEBHOOK_SECRET.
 * `none` means the request carried neither, so the caller decides whether a
 * signed-in farmer may make it instead.
 */
export async function authenticateEdgeRequest(request: RequestInstance): Promise<EdgeAuthResult> {
  const headers = (request as unknown as { headers?: Headers }).headers
  const sigHeader = headers?.get?.('x-openfarming-signature') ?? null
  const tsHeader = headers?.get?.('x-openfarming-timestamp') ?? null
  const edgeSecret = String(process.env.SECURITY_EDGE_WEBHOOK_SECRET || (env as unknown as Record<string, unknown>).SECURITY_EDGE_WEBHOOK_SECRET || '').trim()

  const apiKey = resolveApiKeyAccess(request as unknown as { headers?: Headers | null }, 'edge:ingest')
  if (apiKey.matched) {
    if (!apiKey.valid || !apiKey.farmId)
      return { kind: 'refused', response: Response.json({ ok: false, message: apiKey.reason ?? 'Unauthorized API key.' }, { status: apiKey.status ?? 401, headers: { ...PRIVATE_JSON, ...apiKey.quotaHeaders } }) }
    return { kind: 'edge', farmId: apiKey.farmId, payload: null, headers: apiKey.quotaHeaders, forget: () => {} }
  }

  if (!(sigHeader && tsHeader && edgeSecret))
    return { kind: 'none' }

  const rawBody = typeof (request as { clone?: () => Request }).clone === 'function'
    ? await (request as unknown as Request).clone().text().catch(() => '')
    : JSON.stringify((request as { jsonBody?: unknown }).jsonBody ?? {})
  let payload: Record<string, unknown> | null = null
  let farmId: number | null = null
  try {
    const parsed = JSON.parse(rawBody)
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      payload = parsed as Record<string, unknown>
      farmId = holdingId(payload.farm_id ?? payload.farmId)
    }
  }
  catch {
    // Not JSON: refused just below, because no payload was read.
  }
  if (!farmId || !payload)
    return { kind: 'refused', response: Response.json({ ok: false, message: 'Signed JSON body must include a valid farm_id.' }, { status: 422, headers: PRIVATE_JSON }) }

  // Each holding signs with its own key derived from the deployment secret,
  // so a hub can only ever post for the holding it was issued for. The shared
  // secret itself is never accepted as a signing key.
  const holdingSecret = createHmac('sha256', edgeSecret).update(`openfarm.ing:edge:farm:${farmId}`, 'utf8').digest('hex')
  const verified = verifySensorIngestSignatureDetailed({ secret: holdingSecret, timestampHeader: tsHeader, signatureHeader: sigHeader, rawBody, maxSkewSeconds: EDGE_HMAC_MAX_SKEW_SECONDS })
  if (!verified.valid || verified.ts === undefined || !verified.sigHex)
    return { kind: 'refused', response: Response.json({ ok: false, message: 'Invalid sensor ingest signature.' }, { status: 401, headers: PRIVATE_JSON }) }

  // Remember the signed request for twice the allowed skew, so a replay with
  // the same body and signature, however it is cased or formatted, is refused.
  // A dock that never got its answer sends the request again as it was, with
  // the same idempotency key: that one goes on to the receipt, which gives the
  // first answer. The key is not signed, so any other key is a replay.
  const replayKey = createHash('sha256')
    .update(`${farmId}:${verified.ts}:${verified.sigHex}:${rawBody}`, 'utf8')
    .digest('hex')
  const idemKey = readIdempotencyKey(request as unknown as { headers?: Headers | null }) ?? ''
  if (!opsKvSetIfAbsent(NS_EDGE_HMAC_REPLAY, replayKey, idemKey, EDGE_REPLAY_SECONDS) && (!idemKey || opsKvGet(NS_EDGE_HMAC_REPLAY, replayKey) !== idemKey))
    return { kind: 'refused', response: Response.json({ ok: false, message: 'Replayed sensor ingest signature rejected.' }, { status: 409, headers: PRIVATE_JSON }) }

  return { kind: 'edge', farmId, payload, headers: {}, forget: () => { opsKvDelete(NS_EDGE_HMAC_REPLAY, replayKey) } }
}

/** Run a dock's request. One the server failed was not taken, so the dock may send the same signed request again. */
export async function answerEdge(edge: EdgeAuthResult, work: () => Promise<Response>): Promise<Response> {
  const forget = () => {
    if (edge.kind === 'edge')
      edge.forget()
  }
  try {
    const response = await work()
    if (response.status >= 500)
      forget()
    return response
  }
  catch (error) {
    forget()
    throw error
  }
}
