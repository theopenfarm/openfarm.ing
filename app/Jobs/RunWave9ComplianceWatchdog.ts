import { log } from '@stacksjs/logging'
import { Job } from '@stacksjs/queue'
import Farm from '../Models/Farm'
import { listFieldSprayLockouts } from '../Support/agronomy/phi-rei-lockout'
import { listWaterPermits } from '../Support/agronomy/water-permit'
import { listVeterinaryTreatments } from '../Support/herding/veterinary-withdrawal'
import { recordScheduledJobHeartbeat } from '../Support/notifications/dispatcher'
import { listEdgeDevices } from '../Support/security/edge-enrollment'
import { listCspViolationSummary, verifyHoldingAuditChain } from '../Support/security/holding-audit'

export interface HoldingWatchdogFinding {
  farmId: number
  category: 'phi_rei' | 'tamg_withdrawal' | 'edge_key_age' | 'water_permit' | 'audit_chain' | 'csp_spike'
  severity: 'info' | 'warning' | 'critical'
  message: string
}

export function evaluateHoldingComplianceWatchdog(farmId: number, nowMs = Date.now()): HoldingWatchdogFinding[] {
  const findings: HoldingWatchdogFinding[] = []

  // 1. Active PHI/REI lockouts
  const activePhi = listFieldSprayLockouts(farmId).filter(l => Date.parse(l.phiExpiresAt) > nowMs)
  if (activePhi.length > 0) {
    findings.push({
      farmId,
      category: 'phi_rei',
      severity: 'info',
      message: `${activePhi.length} parcel(s) carry active spray PHI/REI lockouts.`,
    })
  }

  // 2. Active TAMG veterinary withdrawals
  const activeVet = listVeterinaryTreatments(farmId).filter(
    v => Date.parse(v.milkClearedAt) > nowMs || Date.parse(v.meatClearedAt) > nowMs,
  )
  if (activeVet.length > 0) {
    findings.push({
      farmId,
      category: 'tamg_withdrawal',
      severity: 'warning',
      message: `${activeVet.length} active TAMG veterinary milk/meat withdrawal lock(s) enforced.`,
    })
  }

  // 3. Edge Ed25519 device key age (> 180 days)
  for (const dev of listEdgeDevices(farmId)) {
    if (dev.status !== 'active')
      continue
    const refIso = dev.rotatedAt ?? dev.enrolledAt
    const ageDays = Math.floor((nowMs - Date.parse(refIso)) / 86_400_000)
    if (ageDays >= 180) {
      findings.push({
        farmId,
        category: 'edge_key_age',
        severity: 'warning',
        message: `Edge device ${dev.deviceId} Ed25519 key is ${ageDays} days old (>= 180d SLA); rotate key.`,
      })
    }
  }

  // 4. Water abstraction permit quota >= 80%
  for (const permit of listWaterPermits(farmId)) {
    if (permit.utilizationPct >= 80) {
      findings.push({
        farmId,
        category: 'water_permit',
        severity: permit.utilizationPct >= 95 ? 'critical' : 'warning',
        message: `Water permit ${permit.permitId} (${permit.sourceName}) at ${permit.utilizationPct}% of annual limit.`,
      })
    }
  }

  // 5. Tamper-evident audit chain verification
  const chain = verifyHoldingAuditChain(farmId)
  if (!chain.valid) {
    findings.push({
      farmId,
      category: 'audit_chain',
      severity: 'critical',
      message: `Holding security audit hash chain failed at sequence #${chain.brokenAtSeq ?? '?'}.`,
    })
  }

  return findings
}

/**
 * Daily proactive watchdog auditing PHI/REI locks, TAMG veterinary withdrawals,
 * Ed25519 edge hardware key age, water-abstraction quotas, CSP spikes, and
 * holding audit-chain integrity.
 */
export default new Job({
  name: 'RunWave9ComplianceWatchdog',
  description: 'Audit PHI/REI, TAMG vet withdrawals, edge key rotation age, water quotas, and audit chain integrity',
  queue: 'default',
  tries: 2,
  backoff: 30,

  async handle() {
    let farms: any[] = []
    try {
      farms = await Farm.all() as any[]
    }
    catch (error) {
      const msg = error instanceof Error ? error.message : String(error)
      log.error(`[wave9-watchdog] failed to load holdings: ${msg}`)
      recordScheduledJobHeartbeat('RunWave9ComplianceWatchdog', 'failed', `load_farms_error: ${msg.slice(0, 120)}`)
      throw error
    }

    const findings: HoldingWatchdogFinding[] = []
    for (const farm of farms) {
      if (!farm?.id || farm?.deleted_at)
        continue
      try {
        findings.push(...evaluateHoldingComplianceWatchdog(Number(farm.id)))
      }
      catch (err) {
        log.warn(`[wave9-watchdog] failed auditing farm ${farm.id}: ${err instanceof Error ? err.message : String(err)}`)
      }
    }

    const cspBuckets = listCspViolationSummary()
    const totalCsp = cspBuckets.reduce((sum, b) => sum + b.count, 0)
    if (totalCsp >= 25) {
      findings.push({
        farmId: 0,
        category: 'csp_spike',
        severity: 'warning',
        message: `CSP violation spike detected (${totalCsp} reports across ${cspBuckets.length} bucket(s)).`,
      })
    }

    let hasCritical = false
    for (const f of findings) {
      if (f.severity === 'critical') {
        hasCritical = true
        log.error(`[wave9-watchdog] farm ${f.farmId} (${f.category}): ${f.message}`)
      }
      else {
        log.warn(`[wave9-watchdog] farm ${f.farmId} (${f.category}): ${f.message}`)
      }
    }

    recordScheduledJobHeartbeat('RunWave9ComplianceWatchdog', hasCritical ? 'failed' : 'ok', `${findings.length} finding(s)`)
    return { findingsCount: findings.length, findings }
  },
})
