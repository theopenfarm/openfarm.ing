import process from 'node:process'
import { defineCommand, log } from '@stacksjs/cli'
import Farm from '../Models/Farm'
import SecurityIncident from '../Models/SecurityIncident'
import { computeIncidentChainHash, SECURITY_GENESIS_HASH } from '../Support/security/privacy'

export interface ChainAuditResult {
  farmsChecked: number
  incidentsChecked: number
  brokenLinks: number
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

  // For incidents written by ingestSecuritySignals (response_log[0].actor === 'system:fusion'),
  // recompute the cryptographic payload digest to detect direct SQLite row tampering.
  const fusionEntry = responseLog?.[0]
  if (!fusionEntry || fusionEntry.actor !== 'system:fusion' || typeof fusionEntry.at !== 'string')
    return true

  const deterrenceEntry = responseLog.find(e => e.actor === 'system:deterrence')
  const basePayload = {
    farmId: Number(inc.farm_id),
    threatKind: String(inc.threat_kind),
    subject: String(inc.subject ?? ''),
    severity: String(inc.severity),
    zoneLabel: String(inc.zone_label ?? ''),
    triggers,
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
  const farms = await Farm.all() as any[]
  let incidentsChecked = 0
  let brokenLinks = 0

  for (const farm of farms) {
    if (!farm?.id)
      continue
    const incidents = await SecurityIncident
      .where('farm_id', Number(farm.id))
      .orderBy('id')
      .get() as any[]

    let expectedPrev = SECURITY_GENESIS_HASH
    for (const inc of incidents) {
      incidentsChecked += 1
      const prevHash = String(inc.prev_hash ?? '')
      const storedHash = String(inc.evidence_sha256 ?? '')
      let rowBroken = false

      if (prevHash !== expectedPrev)
        rowBroken = true
      if (!SHA256_HEX_RE.test(storedHash)) {
        rowBroken = true
      }
      else {
        if (inc.purged_at) {
          const expectedReceipt = computeIncidentChainHash(
            storedHash,
            { event: 'gdpr.retention_purged', incidentId: Number(inc.id), farmId: Number(inc.farm_id) },
            String(inc.purged_at),
          )
          if (String(inc.purge_receipt_sha256 ?? '') !== expectedReceipt)
            rowBroken = true
        }
        else if (!verifyIncidentPayloadHash(inc, prevHash, storedHash)) {
          rowBroken = true
        }
        expectedPrev = storedHash
      }

      if (rowBroken)
        brokenLinks += 1
    }
  }

  return {
    farmsChecked: farms.length,
    incidentsChecked,
    brokenLinks,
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
