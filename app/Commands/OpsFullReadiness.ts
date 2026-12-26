import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import process from 'node:process'
import { defineCommand, log } from '@stacksjs/cli'
import { sendAlert } from '@stacksjs/notifications'
import Farm from '../Models/Farm'
import { liveHoldings } from '../Support/holdings'
import { summarizeAiActGovernance } from '../Support/security/ai-act-ledger'
import { evaluateOpenFarmProdPosture } from '../Support/security/feature-killswitch'
import { verifyHoldingKeyTransparency } from '../Support/security/shamir-key-transparency'
import { evaluatePlatformSlo } from '../Support/security/slo-quota'
import { runComplianceAuditReport } from './ComplianceAudit'

export default defineCommand({
  name: 'ops:readiness',
  description: 'Consolidated pre-deploy readiness check covering security.txt, SLO budget, Key Transparency, AI Act HITL, and prod posture',

  async handle() {
    try {
      const slo = evaluatePlatformSlo()
      const posture = evaluateOpenFarmProdPosture(process.env)
      let secTxtDays = Number.NaN
      try {
        const raw = readFileSync(join(process.cwd(), 'public/.well-known/security.txt'), 'utf8')
        const m = /^Expires:\s*(.+)$/im.exec(raw)
        if (m) secTxtDays = Math.round((Date.parse(m[1]!.trim()) - Date.now()) / 86_400_000)
      }
      catch {
        log.warn('[ops] public/.well-known/security.txt could not be read, so its expiry is unknown')
      }

      let farms: Array<{ id?: number | string }> = []
      let dbFailed = false
      try {
        farms = await Farm.all() as Array<{ id?: number | string }>
      }
      catch (err) {
        const msg = err instanceof Error ? err.message : String(err)
        dbFailed = true
        log.error(`[ops:readiness] DB query failed: ${msg}`)
      }

      let pendingAi = 0
      const ktBroken: number[] = []
      const auditBroken: number[] = []
      const unreadable = new Set<number>()
      let complianceNonCompliant = 0
      for (const farm of farms) {
        if (!farm?.id) continue
        const id = Number(farm.id)
        try {
          pendingAi += summarizeAiActGovernance(id).pendingHumanReview
        }
        catch (err) {
          log.error(`[ops:readiness] AI Act ledger of farm ${id} cannot be read: ${err instanceof Error ? err.message : String(err)}`)
          unreadable.add(id)
        }
        try {
          if (!verifyHoldingKeyTransparency(id).valid) ktBroken.push(id)
        }
        catch (err) {
          log.error(`[ops:readiness] Key Transparency log of farm ${id} cannot be read: ${err instanceof Error ? err.message : String(err)}`)
          ktBroken.push(id)
        }
      }

      if (!dbFailed) {
        try {
          // One holding at a time, so a ledger that cannot be read hides only its own holding.
          for (const holding of await liveHoldings()) {
            try {
              const compliance = await runComplianceAuditReport({ holdings: [holding] })
              complianceNonCompliant += compliance.nonCompliantCount
              if (compliance.brokenAuditChains > 0)
                auditBroken.push(holding.id)
            }
            catch (err) {
              log.error(`[ops:readiness] Compliance records of farm ${holding.id} cannot be read: ${err instanceof Error ? err.message : String(err)}`)
              unreadable.add(holding.id)
            }
          }
        }
        catch (err) {
          log.warn(`[ops:readiness] Four-pillar compliance summary could not be computed: ${err instanceof Error ? err.message : String(err)}`)
        }
      }

      log.info(`[ops:readiness] SLO=${slo.observedAvailabilityPct}% (${slo.alertState}), security.txt=${secTxtDays}d, prodPosture=${posture.passed ? 'PASS' : 'FAIL'}, ktBroken=${ktBroken.length}, auditBroken=${auditBroken.length}, complianceNonCompliant=${complianceNonCompliant}, unreadable=${unreadable.size}, aiPendingHitl=${pendingAi}`)
      for (const finding of posture.findings.filter(finding => finding.severity === 'warning'))
        log.warn(`[ops:readiness] ${finding.code}: ${finding.message}`)
      // A burnt error budget is reported, never a reason to refuse a release:
      // the release may be the fix.
      if (slo.alertState === 'exhausted' || slo.alertState === 'fast_burn')
        log.warn(`[ops:readiness] SLO error budget is ${slo.alertState}; the release goes ahead.`)
      // The same for a broken Key Transparency log. One holding's damaged log
      // must not stop every deploy, the one that repairs it included, but
      // somebody has to look at it: possible tampering is told to people.
      if (ktBroken.length > 0) {
        log.error(`[ops:readiness] Key Transparency log BROKEN for farm(s) ${ktBroken.join(', ')}: entries were changed, removed or cannot be read. The release goes ahead; investigate before trusting those holdings' device keys.`)
        await sendAlert({
          title: `Key Transparency log broken for ${ktBroken.length} holding(s)`,
          source: 'ops:readiness',
          detail: [
            `Farm ids: ${ktBroken.join(', ')}`,
            'Entries of the append-only device key log were changed, removed or cannot be read. Investigate before trusting the device keys of these holdings.',
          ],
          url: 'https://openfarm.ing/docs/guide/operations',
        })
      }
      if (unreadable.size > 0) {
        log.error(`[ops:readiness] AI Act ledger or compliance records UNREADABLE for farm(s) ${[...unreadable].join(', ')}. The release goes ahead; repair them.`)
        await sendAlert({
          title: `AI Act ledger or compliance records unreadable for ${unreadable.size} holding(s)`,
          source: 'ops:readiness',
          detail: [
            `Farm ids: ${[...unreadable].join(', ')}`,
            'A stored record is damaged, so pending human reviews, the compliance scorecard and the audit chain of these holdings were not checked. The deploy log names the error.',
          ],
          url: 'https://openfarm.ing/docs/guide/operations',
        })
      }
      if (auditBroken.length > 0) {
        log.error(`[ops:readiness] Holding security audit hash chain BROKEN for farm(s) ${auditBroken.join(', ')}. The release goes ahead; investigate audit trail integrity immediately.`)
        await sendAlert({
          title: `Holding audit hash chain broken for ${auditBroken.length} holding(s)`,
          source: 'ops:readiness',
          detail: [
            `Farm ids: ${auditBroken.join(', ')}`,
            'Tamper-evident holding security audit chain verification failed. Run `buddy compliance:audit --json` and inspect the holding audit trail.',
          ],
          url: 'https://openfarm.ing/docs/guide/regulatory-compliance',
        })
      }
      // Nor may a date in a text file stop a release. security-txt.yml renews
      // it 60 days ahead; closer than 30, somebody has to look at why it did not.
      if (!(secTxtDays > 30)) {
        const state = secTxtDays > 0 ? `expires in ${secTxtDays} days` : 'is missing, unreadable or expired'
        log.warn(`[ops:readiness] security.txt ${state}; the release goes ahead.`)
        await sendAlert({
          title: `security.txt ${state}`,
          source: 'ops:readiness',
          detail: ['The "Renew security.txt" workflow should have renewed it. Run it by hand and merge its pull request.'],
          url: 'https://openfarm.ing/docs/guide/operations',
        })
      }
      const failed = dbFailed || !posture.passed
      if (failed) {
        log.error(`[ops:readiness] Readiness gate FAILED (dbFailed=${dbFailed}, prodPosture=${posture.passed}).`)
        process.exitCode = 1
      }
    }
    catch (error) {
      log.error(`[ops:readiness] Fatal error: ${error instanceof Error ? error.message : String(error)}`)
      process.exitCode = 1
    }
    finally {
      await log.flush()
    }
  },
})
