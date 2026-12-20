import { statSync } from 'node:fs'
import { log } from '@stacksjs/logging'
import { Job } from '@stacksjs/queue'
import { auditAllSecurityChains } from '../Commands/SecurityVerifyChain'
import SecuritySensor from '../Models/SecuritySensor'
import { forecastDockEnergyAutonomy } from '../Support/fleet/dock-energy'
import { recordScheduledJobHeartbeat } from '../Support/notifications/dispatcher'
import { opsKvPurgeExpired, resolveSqliteWalPath } from '../Support/sqlite-kv'

/**
 * Nightly Integrity, SQLite WAL Size & Off-Grid Solar Dock Energy Watchdog.
 *
 * Verifies tamper-evident security hash chains, checks SQLite WAL growth,
 * evaluates off-grid solar dock reserve from live UPS/dock sensor telemetry,
 * and reports its heartbeat to `/api/health/metrics`.
 */
export default new Job({
  name: 'AuditIntegrityAndEnergy',
  description: 'Verify security incident hash chains, SQLite WAL health, and off-grid dock energy autonomy',
  queue: 'default',
  tries: 2,
  backoff: 30,

  async handle() {
    const purgedKv = opsKvPurgeExpired()
    let chain: Awaited<ReturnType<typeof auditAllSecurityChains>>
    try {
      chain = await auditAllSecurityChains()
    }
    catch (error) {
      const msg = error instanceof Error ? error.message : String(error)
      log.error(`[integrity] chain audit failed: ${msg}`)
      recordScheduledJobHeartbeat('AuditIntegrityAndEnergy', 'failed', `chain_error: ${msg.slice(0, 120)}`)
      throw error
    }

    let walBytes = 0
    const walPath = resolveSqliteWalPath()
    if (walPath) {
      try {
        walBytes = statSync(walPath).size
      }
      catch {
        walBytes = 0
      }
    }

    let liveSocPercent: number | null = null
    let dockLabel = 'Reference Off-Grid Dock Baseline (no UPS sensor)'
    try {
      const upsRows = await SecuritySensor.where('kind', 'ups_power').orderBy('battery_percent', 'asc').limit(20).get() as any[]
      const readings = upsRows
        .map(row => Number(row.battery_percent))
        .filter(pct => Number.isFinite(pct) && pct >= 0 && pct <= 100)
      if (readings.length > 0) {
        liveSocPercent = Math.min(...readings)
        dockLabel = `Live UPS/Dock Fleet Worst-Case (${readings.length} node(s))`
      }
    }
    catch {}

    const dockForecast = forecastDockEnergyAutonomy({
      dockName: dockLabel,
      batteryCapacityWh: 5120,
      currentSocPercent: liveSocPercent ?? 76,
      solarArrayWattsPeak: 800,
      expectedSunHoursNext48h: 6,
      baseLoadWatts: 35,
      ambientTempC: 6,
      plannedDroneCharges48h: 6,
    })

    if (chain.brokenLinks > 0)
      log.error(`[integrity] detected ${chain.brokenLinks} broken security chain link(s)`)
    if (walBytes > 64 * 1024 * 1024)
      log.warn(`[integrity] SQLite WAL exceeds 64 MiB (${Math.round(walBytes / 1024 / 1024)} MiB); run ./buddy db:checkpoint`)
    if (dockForecast.throttleNonCriticalFlights)
      log.warn(`[dock-energy] ${dockForecast.advisory}`)

    const status = chain.brokenLinks === 0 ? 'ok' : 'failed'
    recordScheduledJobHeartbeat(
      'AuditIntegrityAndEnergy',
      status,
      `chains=${chain.incidentsChecked}, broken=${chain.brokenLinks}, walBytes=${walBytes}, purgedKv=${purgedKv}, dock=${dockForecast.status}, liveSoc=${liveSocPercent ?? 'baseline'}`,
    )

    return { chain, walBytes, dockForecast, liveSocPercent }
  },
})
