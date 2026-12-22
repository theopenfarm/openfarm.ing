import { isUniqueViolation } from '@stacksjs/orm'
import SecurityPermit from '../../Models/SecurityPermit'
import { validateOutboundWebhookDns, validateOutboundWebhookUrl } from '../integrations/webhooks'

export const AUTO_ESCALATE_SECONDS = { min: 30, max: 600 } as const

/** When something was verified: as recorded, now if it is new, or null when it no longer holds. */
function verifiedAt(answer: boolean | undefined, recorded: unknown, now: Date): string | null {
  const since = recorded ? String(recorded) : null
  if (answer === undefined)
    return since
  return answer ? since ?? now.toISOString() : null
}

/**
 * Save a holding's permit and control-room settings. A field left out keeps
 * its value, and so does a control-room address left blank, since the form
 * never shows the saved one: `removeControlRoom` is what clears it.
 */
export async function updateSecurityPermit(
  farmId: number,
  input: {
    soraPermitRef?: string
    soraExpiresAt?: string
    nightStrobeVerified?: boolean
    gdprSignageVerified?: boolean
    dpiaCompleted?: boolean
    controlRoomProvider?: string
    controlRoomWebhookUrl?: string
    removeControlRoom?: boolean
    autoEscalateSeconds?: number
  },
  now = new Date(),
) {
  const seconds = input.autoEscalateSeconds
  if (seconds !== undefined && !(Number.isInteger(seconds) && seconds >= AUTO_ESCALATE_SECONDS.min && seconds <= AUTO_ESCALATE_SECONDS.max))
    return { ok: false as const, status: 422, error: `The control room delay must be ${AUTO_ESCALATE_SECONDS.min} to ${AUTO_ESCALATE_SECONDS.max} whole seconds.` }
  const webhook = String(input.controlRoomWebhookUrl ?? '').trim()
  if (webhook) {
    const check = validateOutboundWebhookUrl(webhook)
    if (!check.safe)
      return { ok: false as const, status: 422, error: check.reason ?? 'Control-room webhook URL is invalid.' }
    const dnsCheck = await validateOutboundWebhookDns(webhook)
    if (!dnsCheck.safe)
      return { ok: false as const, status: 422, error: dnsCheck.reason ?? 'Control-room webhook URL failed DNS safety verification.' }
  }

  const currentPermit = () => SecurityPermit.where('farm_id', farmId).whereNull('superseded_by_id').orderBy('id', 'asc').first() as unknown as Promise<any>
  const patchFor = (existing: any): Record<string, unknown> => ({
    farm_id: farmId,
    sora_permit_ref: String(input.soraPermitRef ?? existing?.sora_permit_ref ?? '').trim().slice(0, 120),
    sora_expires_at: String(input.soraExpiresAt ?? existing?.sora_expires_at ?? '').trim().slice(0, 40) || null,
    night_strobe_verified: input.nightStrobeVerified ?? Boolean(existing?.night_strobe_verified),
    gdpr_signage_verified_at: verifiedAt(input.gdprSignageVerified, existing?.gdpr_signage_verified_at, now),
    dpia_completed_at: verifiedAt(input.dpiaCompleted, existing?.dpia_completed_at, now),
    control_room_provider: String(input.controlRoomProvider ?? existing?.control_room_provider ?? '').trim().slice(0, 160),
    control_room_webhook_url: webhook || (input.removeControlRoom ? '' : String(existing?.control_room_webhook_url ?? '')),
    auto_escalate_seconds: seconds ?? Number(existing?.auto_escalate_seconds ?? 90),
  })
  const update = (existing: any) => SecurityPermit.where('id', Number(existing.id)).where('farm_id', farmId).update(patchFor(existing) as any)

  const existing = await currentPermit()
  if (existing?.id) {
    await update(existing)
    return { ok: true as const }
  }
  try {
    await SecurityPermit.create(patchFor(null) as any)
  }
  catch (error) {
    // Only a permit saved by a concurrent request is settled here, by
    // updating that one. Any other failure means nothing was saved.
    const raced = isUniqueViolation(error) ? await currentPermit() : null
    if (!raced?.id)
      throw error
    await update(raced)
  }
  return { ok: true as const }
}
