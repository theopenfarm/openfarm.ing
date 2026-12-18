import process from 'node:process'
import { defineCommand, log } from '@stacksjs/cli'
import Farm from '../Models/Farm'
import SecurityIncident from '../Models/SecurityIncident'
import { SECURITY_GENESIS_HASH } from '../Support/security/privacy'

export interface ChainAuditResult {
  farmsChecked: number
  incidentsChecked: number
  brokenLinks: number
}

const SHA256_HEX_RE = /^[a-f0-9]{64}$/i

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
      if (prevHash !== expectedPrev)
        brokenLinks += 1
      if (!SHA256_HEX_RE.test(storedHash))
        brokenLinks += 1
      else
        expectedPrev = storedHash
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
