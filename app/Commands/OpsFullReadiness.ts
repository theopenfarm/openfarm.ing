import { readFileSync } from 'node:fs'
import { join } from 'node:path'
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
    try {
      farms = await Farm.all() as Array<{ id?: number | string }>
    }
    catch {}

    let pendingAi = 0
    let ktBroken = 0
    for (const farm of farms) {
      if (!farm?.id) continue
      const id = Number(farm.id)
      pendingAi += summarizeAiActGovernance(id).pendingHumanReview
      if (!verifyHoldingKeyTransparency(id).valid) ktBroken += 1
    }

    log.info(`[ops:readiness] SLO=${slo.observedAvailabilityPct}% (${slo.alertState}), security.txt=${secTxtDays}d, prodPosture=${posture.passed ? 'PASS' : 'FAIL'}, ktBroken=${ktBroken}, aiPendingHitl=${pendingAi}`)
  },
})
