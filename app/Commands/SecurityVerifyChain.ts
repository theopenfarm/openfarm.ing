import process from 'node:process'
import { defineCommand, log } from '@stacksjs/cli'
import Farm from '../Models/Farm'
import SecurityIncident from '../Models/SecurityIncident'
import { storedFenceReading } from '../Support/security/fence-reading'
import { computeIncidentChainHash, incidentPurgeReceipt, SECURITY_GENESIS_HASH } from '../Support/security/privacy'

/** Why one incident failed verification. */
export type ChainBreak = 'link' | 'malformed_hash' | 'payload' | 'purge_receipt'

export interface BrokenIncident {
  farmId: number
  incidentId: number
  /** Every way this incident failed, in the order checked. */
  reasons: ChainBreak[]
}

export interface ChainAuditResult {
  farmsChecked: number
  incidentsChecked: number
  brokenLinks: number
  /** Each incident that failed, so an operator can find it. */
  broken: BrokenIncident[]
}

const CHAIN_BREAK_TEXT: Record<ChainBreak, string> = {
  link: 'its link does not lead to the incident before it',
  malformed_hash: 'its stored hash is not a SHA-256 digest',
  payload: 'its contents no longer match its hash',
  purge_receipt: 'its purge receipt does not match',
}

const SHA256_HEX_RE = /^[a-f0-9]{64}$/i
const VALID_SEVERITIES = new Set(['low', 'medium', 'high', 'critical'])
const VALID_STATUSES = new Set(['open', 'verifying', 'escalated', 'resolved', 'dismissed', 'suppressed'])

function safeJsonParseArray(raw: unknown): Array<Record<string, unknown>> | null {
  if (Array.isArray(raw))
    return raw as Array<Record<string, unknown>>
  if (typeof raw !== 'string')
    return null
  try {
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed : null
  }
  catch {
    return null
  }
}

function verifyIncidentPayloadHash(inc: Record<string, any>, prevHash: string, storedHash: string): boolean {
  const responseLog = safeJsonParseArray(inc.response_log)
  const triggers = safeJsonParseArray(inc.fused_triggers)
  if (!triggers)
    return false
  if (!VALID_SEVERITIES.has(String(inc.severity ?? '')))
    return false
  if (!VALID_STATUSES.has(String(inc.status ?? '')))
    return false
  if (!String(inc.threat_kind ?? '').trim())
    return false

  // Every non-purged incident MUST carry a valid system:fusion entry and matching cryptographic payload digest
  // (fail closed if response_log was cleared or altered directly in SQLite).
  const fusionEntry = responseLog?.[0]
  if (!fusionEntry || fusionEntry.actor !== 'system:fusion' || typeof fusionEntry.at !== 'string')
    return false

  const deterrenceEntry = responseLog.find(e => e.actor === 'system:deterrence')
  const fence = storedFenceReading(responseLog)
  const basePayload = {
    farmId: Number(inc.farm_id),
    threatKind: String(inc.threat_kind),
    subject: String(inc.subject ?? ''),
    severity: String(inc.severity),
    zoneLabel: String(inc.zone_label ?? ''),
    triggers,
    // Only an incident raised with a fence reading has one in its hash.
    ...(fence ? { fence } : {}),
  }

  if (!deterrenceEntry) {
    const recomputed = computeIncidentChainHash(prevHash, { ...basePayload, deterrence: null }, fusionEntry.at)
    return recomputed === storedHash
  }

  const cue = String(deterrenceEntry.action ?? '')
  const standoffM = Number(inc.min_standoff_m ?? 30)
  for (const observationOnly of [false, true]) {
    const recomputed = computeIncidentChainHash(
      prevHash,
      { ...basePayload, deterrence: { cue, standoffM, observationOnly } },
      fusionEntry.at,
    )
    if (recomputed === storedHash)
      return true
  }
  return false
}

export async function auditAllSecurityChains(): Promise<ChainAuditResult> {
  // Include soft-deleted farms so legal-hold holdings cannot evade chain verification.
  const farms = (typeof (Farm as any).withTrashed === 'function'
    ? await (Farm as any).withTrashed().get()
    : await Farm.all()) as any[]
  let incidentsChecked = 0
  const broken: BrokenIncident[] = []
  const PAGE_SIZE = 500

  for (const farm of farms) {
    if (!farm?.id)
      continue
    let expectedPrev = SECURITY_GENESIS_HASH
    let lastId = 0

    while (true) {
      const incidents = await SecurityIncident
        .where('farm_id', Number(farm.id))
        .where('id', '>', lastId)
        .orderBy('id')
        .limit(PAGE_SIZE)
        .get() as any[]

      if (incidents.length === 0)
        break

      for (const inc of incidents) {
        lastId = Number(inc.id)
        incidentsChecked += 1
        const prevHash = String(inc.prev_hash ?? '')
        const storedHash = String(inc.evidence_sha256 ?? '')
        const reasons: ChainBreak[] = []

        if (prevHash !== expectedPrev)
          reasons.push('link')
        if (!SHA256_HEX_RE.test(storedHash)) {
          reasons.push('malformed_hash')
        }
        else {
          if (inc.purged_at) {
            // Purged when its retention ran out, or when its holding's owner was erased.
            const receipt = String(inc.purge_receipt_sha256 ?? '')
            const events = ['gdpr.retention_purged', 'gdpr.erasure_purged'] as const
            if (!events.some(event => incidentPurgeReceipt(storedHash, event, Number(inc.id), Number(inc.farm_id), String(inc.purged_at)) === receipt))
              reasons.push('purge_receipt')
          }
          else if (!verifyIncidentPayloadHash(inc, prevHash, storedHash)) {
            reasons.push('payload')
          }
          expectedPrev = storedHash
        }

        if (reasons.length > 0)
          broken.push({ farmId: Number(farm.id), incidentId: Number(inc.id), reasons })
      }

      if (incidents.length < PAGE_SIZE)
        break
    }
  }

  return {
    farmsChecked: farms.length,
    incidentsChecked,
    brokenLinks: broken.length,
    broken,
  }
}

/**
 * `./buddy security:verify-chain`
 *
 * Walks every holding's SecurityIncident SHA-256 hash chain to verify
 * tamper-evidence across the local SQLite database.
 */
export default defineCommand({
  name: 'security:verify-chain',
  description: 'Verify tamper-evident SHA-256 security incident hash chains across all holdings',
  async handle() {
    try {
      const result = await auditAllSecurityChains()
      if (result.brokenLinks > 0) {
        log.error(`Chain verification FAILED: ${result.brokenLinks} broken link(s) across ${result.incidentsChecked} incident(s).`)
        const SHOWN = 50
        for (const row of result.broken.slice(0, SHOWN))
          log.error(`  holding ${row.farmId}, incident ${row.incidentId}: ${row.reasons.map(reason => CHAIN_BREAK_TEXT[reason]).join('; ')}`)
        if (result.broken.length > SHOWN)
          log.error(`  and ${result.broken.length - SHOWN} more.`)
        process.exitCode = 1
      }
      else {
        log.success(`Chain verification OK: ${result.incidentsChecked} incident(s) verified across ${result.farmsChecked} holding(s).`)
      }
    }
    catch (error) {
      log.error(`Chain verification error: ${error instanceof Error ? error.message : String(error)}`)
      process.exitCode = 1
    }
    await log.flush()
  },
})
