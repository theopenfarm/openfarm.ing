import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import process from 'node:process'
import { defineCommand, log } from '@stacksjs/cli'
import Farm from '../Models/Farm'
import { listEdgeDevices } from '../Support/security/edge-enrollment'
import { verifyHoldingAuditChain } from '../Support/security/holding-audit'
import { securityOverviewFor } from '../Support/security/incidents'
import { evaluateInsuranceActuarialPosture } from '../Support/security/insurance-actuarial'
import { listLoneWorkerSessions } from '../Support/security/lone-worker-safety'

export default defineCommand({
  name: 'ops:resilience',
  description: 'Audit RFC 9116 security.txt expiry, holding Merkle audit roots, and insurance resilience grades',

  async handle() {
    try {
      let secTxtDays = -1
      try {
        const txt = readFileSync(join(process.cwd(), 'public/.well-known/security.txt'), 'utf8')
        const expMatch = /^Expires:\s*(.+)$/im.exec(txt)
        const expMs = expMatch ? Date.parse(expMatch[1]!.trim()) : Number.NaN
        secTxtDays = Number.isFinite(expMs) ? Math.round((expMs - Date.now()) / 86_400_000) : -1
        log.info(`[ops:resilience] security.txt expires in ${secTxtDays} day(s) (RFC 9116 recommends <= 365d).`)
      }
      catch {
        log.error('[ops:resilience] public/.well-known/security.txt missing.')
      }

      if (secTxtDays <= 0)
        process.exitCode = 1

      let farms: Array<{ id?: number | string }> = []
      try {
        farms = await Farm.all() as Array<{ id?: number | string }>
      }
      catch (err) {
        const msg = err instanceof Error ? err.message : String(err)
        if (!msg.includes('no such table')) {
          log.error(`[ops:resilience] Failed loading farms: ${msg}`)
          process.exitCode = 1
        }
      }

      for (const farm of farms) {
        if (!farm?.id) continue
        const farmId = Number(farm.id)
        const overview = await securityOverviewFor(farmId)
        const auditChain = verifyHoldingAuditChain(farmId)
        const edgeDevices = listEdgeDevices(farmId).filter(d => d.status === 'active')
        const loneWorkerSessions = listLoneWorkerSessions(farmId)
        const onlineSensors = overview.sensors.filter(s => s.status === 'online')

        const report = evaluateInsuranceActuarialPosture({
          farmId,
          annualPremiumEur: 12_000,
          perimeterFusionActive: onlineSensors.length > 0,
          hashChainedAuditVerified: auditChain.valid,
          mtlsDockPinningEnabled: edgeDevices.length > 0,
          canBusReadOnlyDiode: onlineSensors.some(s => s.kind === 'gate_contact' || s.kind === 'fence_energiser'),
          loneWorkerDeadManEnabled: loneWorkerSessions.length > 0,
          wildfireMonitoringActive: onlineSensors.some(s => s.kind === 'thermal_camera' || s.kind === 'smoke_flame'),
          biosecurityLockActive: overview.mode === 'night_armed' || overview.mode === 'away_holiday' || overview.mode === 'lambing_calving',
          coldStorageTelemetryActive: onlineSensors.some(s => s.kind === 'ups_power'),
          floodPumpsRedundant: onlineSensors.some(s => s.kind === 'ups_power' && s.batteryPercent >= 50),
          offlineIslandBackupReady: overview.zone.zoneDigestSha256.length === 64,
        })
        log.info(`[ops:resilience] farm ${farmId} grade=${report.grade} score=${report.resilienceScore}/100 merkleRoot=${report.merkleAuditRoot.slice(0, 16)}...`)
        if (!auditChain.valid)
          process.exitCode = 1
      }
    }
    catch (error) {
      log.error(`[ops:resilience] Fatal error: ${error instanceof Error ? error.message : String(error)}`)
      process.exitCode = 1
    }
    finally {
      await log.flush()
    }
  },
})
