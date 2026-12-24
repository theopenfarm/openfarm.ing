import process from 'node:process'
import { defineCommand, log } from '@stacksjs/cli'
import { liveHoldings } from '../Support/holdings'
import { evaluateHoldingComplianceScorecard } from '../Support/security/compliance-scorecard'
import { securityOverviewFor } from '../Support/security/incidents'

/**
 * `buddy compliance:audit`
 *
 * Audits every live holding across all four strict EU/German regulatory pillars:
 * EU Aviation (2019/947, 376/2014), Plant Protection (PflSchG, EU 2023/564),
 * German TierSchG / TAMG, and GDPR / BDSG §4 (Art. 12-35).
 */
export default defineCommand({
  name: 'compliance:audit',
  description: 'Audit every live holding across EU aviation, plant-protection, TierSchG, and GDPR/BDSG compliance pillars',

  async handle() {
    try {
      const holdings = await liveHoldings()
      let nonCompliant = 0
      for (const h of holdings) {
        const overview = await securityOverviewFor(h.id)
        const card = evaluateHoldingComplianceScorecard({
          farmId: h.id,
          farmName: h.name,
          overview,
        })
        const line = `[compliance:audit] farm=${h.id} (${h.name}) score=${card.overallScore}/100 status=${card.overallStatus} blocking=${card.blockingCount} warnings=${card.warningCount}`
        if (card.overallStatus === 'non_compliant') {
          nonCompliant++
          log.error(line)
          for (const p of Object.values(card.pillars)) {
            for (const f of p.blockingFindings)
              log.error(`  - [${p.pillar}] BLOCK: ${f}`)
          }
        }
        else if (card.overallStatus === 'attention_needed') {
          log.warn(line)
        }
        else {
          log.info(line)
        }
      }
      log.info(`[compliance:audit] Audited ${holdings.length} holding(s); nonCompliant=${nonCompliant}`)
      if (nonCompliant > 0)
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
