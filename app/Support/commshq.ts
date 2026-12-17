import type { CommsHqContactInput } from '@stacksjs/email/drivers/commshq'
import { config } from '@stacksjs/config'
import { provisionCommsHqSignupForm, upsertCommsHqContact } from '@stacksjs/email/drivers/commshq'
import { integrationEnvironment, REMOTE_TELEMETRY_ENVIRONMENTS } from '@stacksjs/env'
import { log } from '@stacksjs/logging'

const DEFAULT_WAITLIST_AUDIENCE_ID = 'c55c2b2f-0ec1-4298-aa15-3fe7333e7fab'
let cachedAudienceId: string | null = null

async function resolveAudienceId(url: string, key: string): Promise<string | undefined> {
  const configured = String(process.env.COMMSHQ_AUDIENCE_ID || '').trim()
  if (configured)
    return configured
  if (cachedAudienceId)
    return cachedAudienceId

  const provisioned = await provisionCommsHqSignupForm(
    { origin: 'https://openfarm.ing', listName: 'Open Farming Waitlist' },
    { url, key },
  )
  if (provisioned.ok && provisioned.data?.audienceId) {
    cachedAudienceId = provisioned.data.audienceId
    return cachedAudienceId
  }

  return DEFAULT_WAITLIST_AUDIENCE_ID
}

/**
 * Sync a waitlist or early-access contact into CommsHQ when connected in
 * production or staging. Local, test, and CI runs stay offline.
 */
export async function syncCommsHqContact(input: CommsHqContactInput): Promise<void> {
  const key = String(config.services?.commshq?.key || process.env.COMMSHQ_KEY || '').trim()
  if (!key)
    return

  const environment = integrationEnvironment()
  if (!environment || !(REMOTE_TELEMETRY_ENVIRONMENTS as readonly string[]).includes(environment))
    return

  const url = config.services?.commshq?.url || process.env.COMMSHQ_URL || 'https://commshq.org'
  const audience = input.audience || await resolveAudienceId(url, key)

  const result = await upsertCommsHqContact(
    { ...input, ...(audience ? { audience } : {}) },
    { url, key },
  )

  if (!result.ok)
    log.warn(`[commshq] contact sync failed: ${result.error}`)
}
