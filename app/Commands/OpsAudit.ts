import { defineCommand, log } from '@stacksjs/cli'
import { evaluateHoldingComplianceWatchdog } from '../Jobs/RunWave9ComplianceWatchdog'
import Farm from '../Models/Farm'
import { listCspViolationSummary } from '../Support/security/holding-audit'

export default defineCommand({
  name: 'ops:audit',
  description: 'Audit holdings for PHI/REI lockouts, TAMG vet withdrawals, edge key rotation age, water quotas, and CSP violations',

  async handle() {
    let farms: any[] = []
    try {
      farms = await Farm.all() as any[]
    }
    catch (error) {
      log.error(`[ops:audit] Failed to load holdings from database: ${error instanceof Error ? error.message : String(error)}`)
      process.exitCode = 1
      await log.flush()
      return
    }

    let totalFindings = 0
    let criticalFindings = 0
    for (const farm of farms) {
      if (!farm?.id)
        continue
      const findings = evaluateHoldingComplianceWatchdog(Number(farm.id))
      totalFindings += findings.length
      for (const f of findings) {
        if (f.severity === 'critical')
          criticalFindings++
        log.info(`[ops:audit] farm ${f.farmId} [${f.severity}] (${f.category}): ${f.message}`)
      }
    }

    const csp = listCspViolationSummary()
    log.info(`[ops:audit] Completed across ${farms.length} holding(s): ${totalFindings} finding(s) (${criticalFindings} critical), ${csp.length} CSP violation bucket(s).`)
    if (criticalFindings > 0)
      process.exitCode = 1
    await log.flush()
  },
})
