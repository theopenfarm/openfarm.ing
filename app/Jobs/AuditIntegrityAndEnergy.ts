import { statSync } from 'node:fs'
import { log } from '@stacksjs/logging'
import { Job } from '@stacksjs/queue'
import { auditAllSecurityChains } from '../Commands/SecurityVerifyChain'
import { forecastDockEnergyAutonomy } from '../Support/fleet/dock-energy'
import { recordScheduledJobHeartbeat } from '../Support/notifications/dispatcher'
import { opsKvPurgeExpired, resolveSqliteWalPath } from '../Support/sqlite-kv'

/**
 * Nightly Integrity, SQLite WAL Size & Off-Grid Solar Dock Energy Watchdog.
 *
 * Verifies tamper-evident security hash chains, checks SQLite WAL growth,
 * evaluates off-grid solar dock reserve, and reports its heartbeat to
 * `/api/health/metrics`.
 */
export default new Job({
  name: 'AuditIntegrityAndEnergy',
  description: 'Verify security incident hash chains, SQLite WAL health, and off-grid dock energy autonomy',
  queue: 'default',
  tries: 2,
  backoff: 30,

  async handle() {
    const purgedKv = opsKvPurgeExpired()
    const chain = await auditAllSecurityChains()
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

    const dockForecast = forecastDockEnergyAutonomy({
      dockName: 'Primary Off-Grid Dock Baseline',
      batteryCapacityWh: 5120,
      currentSocPercent: 76,
      solarArrayWattsPeak: 800,
      expectedSunHoursNext48h: 6,
      baseLoadWatts: 35,
      ambientTempC: 6,
      plannedDroneCharges48h: 6,
    })

    if (chain.brokenLinks > 0)
      log.error(`[integrity] detected ${chain.brokenLinks} broken security chain link(s)`)
    if (walBytes > 64 * 1024 * 1024)
      log.warn(`[integrity] SQLite WAL exceeds 64 MiB (${Math.round(walBytes / 1024 / 1024)} MiB); run ./buddy db:backup`)
    if (dockForecast.throttleNonCriticalFlights)
      log.warn(`[dock-energy] ${dockForecast.advisory}`)

    const status = chain.brokenLinks === 0 ? 'ok' : 'failed'
    recordScheduledJobHeartbeat(
      'AuditIntegrityAndEnergy',
      status,
      `chains=${chain.incidentsChecked}, broken=${chain.brokenLinks}, walBytes=${walBytes}, purgedKv=${purgedKv}, dock=${dockForecast.status}`,
    )

    return { chain, walBytes, dockForecast }
  },
})
