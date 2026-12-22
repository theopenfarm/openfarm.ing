import { log } from '@stacksjs/logging'
import { Job } from '@stacksjs/queue'
import { checkFieldEntryClearance, listFieldSprayLockouts } from '../Support/agronomy/phi-rei-lockout'
import { listWaterPermits } from '../Support/agronomy/water-permit'
import { listVeterinaryTreatments } from '../Support/herding/veterinary-withdrawal'
import type { LiveHolding } from '../Support/holdings'
import { liveHoldings } from '../Support/holdings'
import { recordScheduledJobHeartbeat } from '../Support/notifications/dispatcher'
import type { UpkeepNotice } from '../Support/notifications/upkeep'
import { tellOwnerOnce } from '../Support/notifications/upkeep'
import { listEdgeDevices } from '../Support/security/edge-enrollment'
import { listCspViolationSummary, verifyHoldingAuditChain } from '../Support/security/holding-audit'

export interface HoldingWatchdogFinding {
  farmId: number
  category: 'phi_rei' | 'tamg_withdrawal' | 'edge_key_age' | 'water_permit' | 'audit_chain' | 'csp_spike'
  severity: 'info' | 'warning' | 'critical'
  message: string
  /** Set when the owner can do something about it, and so is told. */
  notice?: UpkeepNotice
}

export function evaluateHoldingComplianceWatchdog(farmId: number, nowMs = Date.now()): HoldingWatchdogFinding[] {
  const findings: HoldingWatchdogFinding[] = []

  // 1. Active PHI/REI lockouts
  try {
    const fields = new Set(listFieldSprayLockouts(farmId).map(l => l.fieldId))
    let blocked = 0
    for (const field of fields) {
      const checks = (['human_scout', 'livestock_graze', 'harvest'] as const)
        .map(activity => checkFieldEntryClearance(farmId, field, activity, new Date(nowMs).toISOString()))
      if (checks.some(c => c.unavailable))
        findings.push({ farmId, category: 'phi_rei', severity: 'critical', message: `Field ${field} treatment ledger unavailable.` })
      else if (checks.some(c => !c.cleared))
        blocked++
    }
    if (blocked)
      findings.push({ farmId, category: 'phi_rei', severity: 'info', message: `${blocked} parcel(s) carry active spray PHI/REI or grazing lockouts.` })
  }
  catch {
    findings.push({ farmId, category: 'phi_rei', severity: 'critical', message: 'Spray treatment ledger unavailable.' })
  }

  try {
    // A treatment whose dates cannot be read is never taken as cleared: it is reported.
    let activeVet = 0
    let unreadableVet = 0
    for (const v of listVeterinaryTreatments(farmId)) {
      const administered = Date.parse(v.administeredAt)
      const milk = Date.parse(v.milkClearedAt)
      const meat = Date.parse(v.meatClearedAt)
      if (![administered, milk, meat].every(Number.isFinite))
        unreadableVet += 1
      else if (administered <= nowMs && (milk > nowMs || meat > nowMs))
        activeVet += 1
    }
    if (unreadableVet)
      findings.push({ farmId, category: 'tamg_withdrawal', severity: 'critical', message: `${unreadableVet} veterinary treatment(s) have unreadable dates; withdrawal cannot be confirmed as cleared.`, notice: { keys: Array.from({ length: unreadableVet }, (_, i) => `vet_dates:${i + 1}`), item: { code: 'vet_dates', count: unreadableVet } } })
    if (activeVet)
      findings.push({ farmId, category: 'tamg_withdrawal', severity: 'warning', message: `${activeVet} active TAMG veterinary milk/meat withdrawal lock(s) enforced.` })
  }
  catch {
    findings.push({ farmId, category: 'tamg_withdrawal', severity: 'critical', message: 'Veterinary treatment ledger unavailable.' })
  }

  // 3. Edge Ed25519 device key age (> 180 days)
  for (const dev of listEdgeDevices(farmId)) {
    if (dev.status !== 'active')
      continue
    const refIso = dev.rotatedAt ?? dev.enrolledAt
    const refMs = Date.parse(String(refIso ?? ''))
    if (!Number.isFinite(refMs)) {
      findings.push({ farmId, category: 'edge_key_age', severity: 'critical', message: `Edge device ${dev.deviceId} has no readable enrolment or rotation date; its key age cannot be checked.` })
      continue
    }
    const ageDays = Math.floor((nowMs - refMs) / 86_400_000)
    if (ageDays >= 180) {
      findings.push({
        farmId,
        category: 'edge_key_age',
        severity: 'warning',
        message: `Edge device ${dev.deviceId} Ed25519 key is ${ageDays} days old (>= 180d SLA); rotate key.`,
        notice: { keys: [`device_key:${dev.deviceId}:${refIso}`], item: { code: 'device_key', device: dev.deviceId, days: ageDays } },
      })
    }
  }

  // 4. Water abstraction permit quota >= 80%
  for (const permit of listWaterPermits(farmId)) {
    if (permit.seasonYear === new Date(nowMs).getUTCFullYear() && permit.utilizationPct >= 80) {
      findings.push({
        farmId,
        category: 'water_permit',
        severity: permit.utilizationPct >= 95 ? 'critical' : 'warning',
        message: `Water permit ${permit.permitId} season ${permit.seasonYear} (${permit.sourceName}) at ${permit.utilizationPct}% of annual limit.`,
        notice: {
          keys: [80, 95, 100].filter(stage => permit.utilizationPct >= stage).map(stage => `water:${permit.permitId}:${permit.seasonYear}:${stage}`),
          item: { code: 'water', source: permit.sourceName, year: permit.seasonYear, percent: permit.utilizationPct },
        },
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
      notice: { keys: [`audit_chain:${chain.brokenAtSeq ?? 'unknown'}`], item: { code: 'audit_chain', entry: chain.brokenAtSeq ?? null } },
    })
  }

  return findings
}

/**
 * Daily proactive watchdog auditing PHI/REI locks, TAMG veterinary withdrawals,
 * Ed25519 edge hardware key age, water-abstraction quotas, CSP spikes, and
 * holding audit-chain integrity. What the owner can act on goes to them by
 * email, once.
 */
export default new Job({
  name: 'RunWave9ComplianceWatchdog',
  description: 'Audit PHI/REI, TAMG vet withdrawals, edge key rotation age, water quotas, and audit chain integrity',
  queue: 'default',
  tries: 2,
  backoff: 30,

  async handle() {
    let farms: LiveHolding[]
    try {
      farms = await liveHoldings()
    }
    catch (error) {
      const msg = error instanceof Error ? error.message : String(error)
      log.error(`[wave9-watchdog] failed to load holdings: ${msg}`)
      recordScheduledJobHeartbeat('RunWave9ComplianceWatchdog', 'failed', `load_farms_error: ${msg.slice(0, 120)}`)
      throw error
    }

    const findings: HoldingWatchdogFinding[] = []
    let failedFarms = 0
    for (const farm of farms) {
      try {
        const found = evaluateHoldingComplianceWatchdog(farm.id)
        findings.push(...found)
        if (farm.userId !== null)
          tellOwnerOnce(farm.id, 'compliance', found.flatMap(finding => finding.notice ?? []))
      }
      catch (err) {
        failedFarms += 1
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

    recordScheduledJobHeartbeat(
      'RunWave9ComplianceWatchdog',
      hasCritical || failedFarms > 0 ? 'failed' : 'ok',
      `${findings.length} finding(s), failedFarms=${failedFarms}`,
    )
    return { findingsCount: findings.length, failedFarms, findings }
  },
})
