import { existsSync, statSync } from 'node:fs'
import { log } from '@stacksjs/logging'
import { sendAlert } from '@stacksjs/notifications'
import { Job } from '@stacksjs/queue'
import { checkpointWal } from '../Commands/DbCheckpoint'
import { auditAllSecurityChains } from '../Commands/SecurityVerifyChain'
import SecuritySensor from '../Models/SecuritySensor'
import { backupSpace } from '../Support/backup-space'
import { forecastDockEnergyAutonomy } from '../Support/fleet/dock-energy'
import { timeLimit } from '../Support/job-time-limit'
import { recordScheduledJobHeartbeat } from '../Support/notifications/dispatcher'
import { opsKvPurgeExpired, resolveSqliteDbPath, resolveSqliteWalPath } from '../Support/sqlite-kv'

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
  middleware: [timeLimit(55)],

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

    // Well before the nightly backup, so there is time to make room.
    const databasePath = resolveSqliteDbPath()
    const space = existsSync(databasePath) ? backupSpace(databasePath) : null
    if (space && !space.enough) {
      log.error(`[integrity] the disk is running out: ${space.message}`)
      await sendAlert({
        title: 'No room for the next database backup',
        source: 'AuditIntegrityAndEnergy',
        detail: [space.message, 'Remove old copies from the backups folder or enlarge the disk. A full disk stops every write.'],
        url: 'https://openfarm.ing/docs/guide/operations',
      })
    }

    // SQLite writes the log back into the database by itself but never makes
    // the file smaller. One reader in the way leaves it for the next night.
    let walBytes = 0
    if (resolveSqliteWalPath() && existsSync(databasePath)) {
      try {
        walBytes = checkpointWal(databasePath).walBytesAfter
      }
      catch (error) {
        log.warn(`[integrity] the write-ahead log could not be truncated: ${error instanceof Error ? error.message : String(error)}`)
        walBytes = statSync(`${databasePath}-wal`, { throwIfNoEntry: false })?.size ?? 0
      }
    }

    // The dock forecast runs on the weakest UPS reading the sensors report. With
    // no UPS sensor reporting there is nothing to forecast, so none is made.
    // Capacity and load are the reference dock's specification; no solar
    // forecast is fetched, so none is counted on (the worst case).
    let liveSocPercent: number | null = null
    let upsNodes = 0
    const upsRows = await SecuritySensor.where('kind', 'ups_power').orderBy('battery_percent', 'asc').limit(20).get() as any[]
    const readings = upsRows
      .map(row => row.battery_percent === null || row.battery_percent === undefined ? Number.NaN : Number(row.battery_percent))
      .filter(pct => Number.isFinite(pct) && pct >= 0 && pct <= 100)
    if (readings.length > 0) {
      liveSocPercent = Math.min(...readings)
      upsNodes = readings.length
    }

    const dockForecast = liveSocPercent === null
      ? null
      : forecastDockEnergyAutonomy({
          dockName: `Live UPS/Dock Fleet Worst-Case (${upsNodes} node(s))`,
          batteryCapacityWh: 5120,
          currentSocPercent: liveSocPercent,
          solarArrayWattsPeak: 800,
          expectedSunHoursNext48h: 0,
          baseLoadWatts: 35,
          ambientTempC: 6,
          plannedDroneCharges48h: 6,
          energyPerDroneChargeWh: 380,
        })

    if (chain.brokenLinks > 0)
      log.error(`[integrity] detected ${chain.brokenLinks} broken security chain link(s)`)
    if (walBytes > 64 * 1024 * 1024)
      log.warn(`[integrity] SQLite WAL still exceeds 64 MiB (${Math.round(walBytes / 1024 / 1024)} MiB) after a checkpoint; a connection keeps an old read open`)
    if (dockForecast?.throttleNonCriticalFlights)
      log.warn(`[dock-energy] ${dockForecast.advisory}`)

    const status = chain.brokenLinks === 0 ? 'ok' : 'failed'
    recordScheduledJobHeartbeat(
      'AuditIntegrityAndEnergy',
      status,
      `chains=${chain.incidentsChecked}, broken=${chain.brokenLinks}, walBytes=${walBytes}, purgedKv=${purgedKv}, dock=${dockForecast?.status ?? 'no_ups_sensor'}, liveSoc=${liveSocPercent ?? 'none'}`,
    )

    return { chain, walBytes, dockForecast, liveSocPercent }
  },
})
