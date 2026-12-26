import type { LiveHolding } from '../Support/holdings'
import type { HoldingComplianceScorecard } from '../Support/security/compliance-scorecard'
import type { SecurityOverview } from '../Support/security/security-overview'
import process from 'node:process'
import { defineCommand, log } from '@stacksjs/cli'
import { liveHoldings } from '../Support/holdings'
import { evaluateHoldingComplianceScorecard } from '../Support/security/compliance-scorecard'
import { verifyHoldingAuditChain } from '../Support/security/holding-audit'
import { securityOverviewFor } from '../Support/security/incidents'

export interface ComplianceAuditEntry {
  farmId: number
  farmName: string
  overallScore: number | null
  overallStatus: HoldingComplianceScorecard['overallStatus']
  blockingCount: number
  warningCount: number
  auditChainValid: boolean
  auditChainBrokenAtSeq: number | null
  scorecardSha256: string
  pillars: HoldingComplianceScorecard['pillars']
}

export interface ComplianceAuditReport {
  evaluatedAt: string
  holdingsAudited: number
  nonCompliantCount: number
  brokenAuditChains: number
  entries: ComplianceAuditEntry[]
}

export interface ComplianceAuditOptions {
  now?: Date
  holdings?: LiveHolding[]
  loadOverview?: (farmId: number) => Promise<SecurityOverview>
}

/**
 * Evaluate every live holding's four-pillar compliance scorecard and audit-chain
 * integrity in one deterministic sweep.
 */
export async function runComplianceAuditReport(options: ComplianceAuditOptions = {}): Promise<ComplianceAuditReport> {
  const now = options.now ?? new Date()
  const holdings = options.holdings ?? await liveHoldings()
  const loadOverview = options.loadOverview ?? securityOverviewFor
  const entries: ComplianceAuditEntry[] = []
  let nonCompliantCount = 0
  let brokenAuditChains = 0

  for (const h of holdings) {
    const overview = await loadOverview(h.id)
    const card = evaluateHoldingComplianceScorecard({
      farmId: h.id,
      farmName: h.name,
      overview,
      now,
    })
    const chain = verifyHoldingAuditChain(h.id)
    if (!chain.valid)
      brokenAuditChains++
    if (card.overallStatus === 'non_compliant' || !chain.valid)
      nonCompliantCount++
    entries.push({
      farmId: h.id,
      farmName: h.name,
      overallScore: card.overallScore,
      overallStatus: card.overallStatus,
      blockingCount: card.blockingCount,
      warningCount: card.warningCount,
      auditChainValid: chain.valid,
      auditChainBrokenAtSeq: chain.brokenAtSeq ?? null,
      scorecardSha256: card.scorecardSha256,
      pillars: card.pillars,
    })
  }

  return {
    evaluatedAt: now.toISOString(),
    holdingsAudited: holdings.length,
    nonCompliantCount,
    brokenAuditChains,
    entries,
  }
}

/**
 * `buddy compliance:audit [--json]`
 *
 * Audits every live holding across all four strict EU/German regulatory pillars:
 * EU Aviation (2019/947, 376/2014), Plant Protection (PflSchG, EU 2023/564),
 * German TierSchG / TAMG, and GDPR / BDSG §4 (Art. 12-35), plus tamper-evident
 * audit-chain verification. Exits non-zero if any holding is non-compliant or
 * has a broken audit chain.
 */
export default defineCommand({
  name: 'compliance:audit',
  description: 'Audit every live holding across EU aviation, plant-protection, TierSchG, and GDPR/BDSG compliance pillars (--json for machine output)',

  async handle() {
    const jsonMode = process.argv.includes('--json')
    try {
      const report = await runComplianceAuditReport()
      if (jsonMode) {
        process.stdout.write(`${JSON.stringify(report, null, 2)}\n`)
      }
      else {
        for (const entry of report.entries) {
          const line = `[compliance:audit] farm=${entry.farmId} (${entry.farmName}) score=${entry.overallScore === null ? 'none' : `${entry.overallScore}/100`} status=${entry.overallStatus} blocking=${entry.blockingCount} warnings=${entry.warningCount} auditChain=${entry.auditChainValid ? 'ok' : `BROKEN#${entry.auditChainBrokenAtSeq ?? '?'}`}`
          if (entry.overallStatus === 'non_compliant' || !entry.auditChainValid) {
            log.error(line)
            for (const p of Object.values(entry.pillars)) {
              for (const f of p.blockingFindings)
                log.error(`  - [${p.pillar}] BLOCK: ${f}`)
            }
          }
          else if (entry.overallStatus === 'attention_needed') {
            log.warn(line)
          }
          else {
            log.info(line)
          }
        }
        log.info(`[compliance:audit] Audited ${report.holdingsAudited} holding(s); nonCompliant=${report.nonCompliantCount} brokenChains=${report.brokenAuditChains}`)
      }
      if (report.nonCompliantCount > 0 || report.brokenAuditChains > 0)
        process.exitCode = 1
    }
    catch (error) {
      log.error(`[compliance:audit] Fatal error: ${error instanceof Error ? error.message : String(error)}`)
      process.exitCode = 1
    }
    finally {
      await log.flush()
    }
  },
})
