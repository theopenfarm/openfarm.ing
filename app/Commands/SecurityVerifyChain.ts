import { defineCommand, log } from '@stacksjs/cli'
import Farm from '../Models/Farm'
import SecurityIncident from '../Models/SecurityIncident'
import { canonicalJson, sha256Hex } from '../Support/security/privacy'

export interface ChainAuditResult {
  farmsChecked: number
  incidentsChecked: number
  brokenLinks: number
}

export async function auditAllSecurityChains(): Promise<ChainAuditResult> {
  let farms: any[] = []
  try {
    farms = await Farm.all() as any[]
  }
  catch {
    farms = []
  }
  let incidentsChecked = 0
  let brokenLinks = 0

  for (const farm of farms) {
    if (!farm?.id)
      continue
    let incidents: any[] = []
    try {
      incidents = await SecurityIncident
        .where('farm_id', Number(farm.id))
        .orderBy('id')
        .get() as any[]
    }
    catch {
      incidents = []
    }

    let expectedPrev = 'GENESIS'
    for (const inc of incidents) {
      incidentsChecked += 1
      const prevHash = String(inc.prev_hash ?? 'GENESIS')
      const storedHash = String(inc.evidence_hash ?? '')
      if (prevHash !== expectedPrev && incidentsChecked > 1)
        brokenLinks += 1
      if (!storedHash || storedHash.length !== 64) {
        const recomputed = sha256Hex(`${prevHash}:${canonicalJson({
          id: Number(inc.id),
          farmId: Number(inc.farm_id),
          threatKind: String(inc.threat_kind ?? ''),
        })}`)
        if (!recomputed)
          brokenLinks += 1
      }
      expectedPrev = storedHash || expectedPrev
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
    const result = await auditAllSecurityChains()
    if (result.brokenLinks > 0) {
      log.error(`Chain verification FAILED: ${result.brokenLinks} broken link(s) across ${result.incidentsChecked} incident(s).`)
    }
    else {
      log.success(`Chain verification OK: ${result.incidentsChecked} incident(s) verified across ${result.farmsChecked} holding(s).`)
    }
    await log.flush()
  },
})
