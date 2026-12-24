import type { RequestInstance } from '@stacksjs/types'
import type { LedgerVoid } from './ledger-void'
import { Action } from '@stacksjs/actions'
import { sqliteWriteOptions, db } from '@stacksjs/database'
import { rateLimit } from '@stacksjs/router'
import { seeOther, wantsHtml } from './formResponse'
import { VOID_REASON_MAX } from './ledger-void'
import { isSameOriginRequest, sameOriginRejection } from './sameOrigin'
import { recordHoldingAudit } from './security/holding-audit'
import { requireScopedHolding } from './session'

interface LedgerVoidDefinition {
  name: string
  description: string
  /** Rate-limit bucket. */
  limit: string
  /** The console page the form is on, and the codes it answers with. */
  page: string
  ok: string
  error: string
  auditAction: string
  void: (farmId: number, id: string, by: string, reason: string) => (LedgerVoid & { id: string }) | null
  /** Why this entry may not be voided, or null. Runs in the same write transaction as the void. */
  refuse?: (farmId: number, id: string) => Promise<string | null>
}

/** An endpoint that voids one ledger entry of the caller's holding, with a reason, and audits it. */
export function defineLedgerVoid(definition: LedgerVoidDefinition) {
  return new Action({
    name: definition.name,
    description: definition.description,
    method: 'POST',

    async handle(request: RequestInstance) {
      if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
        return sameOriginRejection()
      await rateLimit(definition.limit, 40).per('minute')
      const scoped = await requireScopedHolding(request as unknown as { headers: Headers }, 'fmis:write')
      if (!scoped.ok)
        return scoped.response

      const { actor, farmId } = scoped
      const back = (answer: string) => seeOther(`${definition.page}?farm=${farmId}&${answer}`, request)
      const refuse = (status: number, message: string) => wantsHtml(request)
        ? back(`e=${definition.error}`)
        : Response.json({ ok: false, message }, { status, headers: scoped.headers })

      const id = String(request.getParam('id') ?? '').trim()
      const rawReason = request.get('reason')
      const reason = typeof rawReason === 'string' ? rawReason.trim() : ''
      if (!reason || reason.length > VOID_REASON_MAX)
        return refuse(422, `Give a reason of at most ${VOID_REASON_MAX} characters.`)

      const by = actor.email ?? `key:${actor.apiKeyId ?? 'api'}`
      let outcome: { refusal: string } | { entry: (LedgerVoid & { id: string }) | null }
      try {
        outcome = await db.transaction(async () => {
          const refusal = await definition.refuse?.(farmId, id) ?? null
          return refusal ? { refusal } : { entry: definition.void(farmId, id, by, reason) }
        }, sqliteWriteOptions())
      }
      catch {
        return wantsHtml(request)
          ? back('e=unavailable')
          : Response.json({ ok: false, message: 'Treatment ledger unavailable.' }, { status: 503, headers: scoped.headers })
      }
      if ('refusal' in outcome)
        return refuse(409, outcome.refusal)
      if (!outcome.entry)
        return refuse(404, 'No such entry in force on this holding.')

      recordHoldingAudit(farmId, { actor: by, action: definition.auditAction, target: `entry:${id}`, metadata: { reason } })
      return wantsHtml(request)
        ? back(`ok=${definition.ok}`)
        : Response.json({ ok: true, data: outcome.entry }, { headers: scoped.headers })
    },
  })
}
