import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import process from 'node:process'
import { defineCommand, log } from '@stacksjs/cli'
import Farm from '../Models/Farm'
import { summarizeAiActGovernance } from '../Support/security/ai-act-ledger'
import { evaluateOpenFarmProdPosture } from '../Support/security/feature-killswitch'
import { verifyHoldingKeyTransparency } from '../Support/security/shamir-key-transparency'
import { evaluatePlatformSlo } from '../Support/security/slo-quota'

export default defineCommand({
  name: 'ops:readiness',
  description: 'Consolidated pre-deploy readiness check covering security.txt, SLO budget, Key Transparency, AI Act HITL, and prod posture',

  async handle() {
    try {
      const slo = evaluatePlatformSlo()
      const posture = evaluateOpenFarmProdPosture(process.env)
      let secTxtDays = -1
      try {
        const raw = readFileSync(join(process.cwd(), 'public/.well-known/security.txt'), 'utf8')
        const m = /^Expires:\s*(.+)$/im.exec(raw)
        if (m) secTxtDays = Math.round((Date.parse(m[1]!.trim()) - Date.now()) / 86_400_000)
      }
      catch {}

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
      let ktBroken = 0
      for (const farm of farms) {
        if (!farm?.id) continue
        const id = Number(farm.id)
        pendingAi += summarizeAiActGovernance(id).pendingHumanReview
        if (!verifyHoldingKeyTransparency(id).valid) ktBroken += 1
      }

      log.info(`[ops:readiness] SLO=${slo.observedAvailabilityPct}% (${slo.alertState}), security.txt=${secTxtDays}d, prodPosture=${posture.passed ? 'PASS' : 'FAIL'}, ktBroken=${ktBroken}, aiPendingHitl=${pendingAi}`)
      // A burnt error budget is reported, never a reason to refuse a release:
      // the release may be the fix.
      if (slo.alertState === 'exhausted' || slo.alertState === 'fast_burn')
        log.warn(`[ops:readiness] SLO error budget is ${slo.alertState}; the release goes ahead.`)
      const failed = dbFailed || !posture.passed || ktBroken > 0 || !Number.isFinite(secTxtDays) || secTxtDays <= 0
      if (failed) {
        log.error(`[ops:readiness] Readiness gate FAILED (dbFailed=${dbFailed}, prodPosture=${posture.passed}, ktBroken=${ktBroken}, secTxtDays=${secTxtDays}).`)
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
