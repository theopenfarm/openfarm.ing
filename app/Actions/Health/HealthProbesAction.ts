import { statSync } from 'node:fs'
import { Action } from '@stacksjs/actions'
import { db } from '@stacksjs/database'
import { resolveSafeRequestId } from '../../Middleware/RequestCorrelation'
import { weatherCircuitState } from '../../Support/agronomy/weather-provider'
import type { BackgroundHealth } from '../../Support/background-health'
import { backgroundHealth } from '../../Support/background-health'
import { opsKvPing, resolveSqliteWalPath } from '../../Support/sqlite-kv'

/**
 * `GET /api/health/live`
 * Fast process liveness probe for Docker, Kubernetes, Hetzner, and systemd.
 */
export const HealthLiveAction = new Action({
  name: 'HealthLiveAction',
  description: 'Fast process liveness probe',
  method: 'GET',

  handle(request: RequestInstance) {
    const requestId = resolveSafeRequestId((request as unknown as { headers?: Headers | null }).headers)
    return Response.json({
      ok: true,
      status: 'alive',
      service: 'openfarm.ing',
      uptimeSeconds: Math.round(process.uptime()),
      timestamp: new Date().toISOString(),
    }, {
      status: 200,
      headers: {
        'Cache-Control': 'no-store',
        'X-Request-Id': requestId,
      },
    })
  },
})

/**
 * `GET /api/health/ready`
 * Dependency readiness probe verifying SQLite operational store, WAL size
 * headroom (< 128 MiB), and non-critical external circuit-breaker state.
 *
 * The deploy probes this, and a 503 rolls the release back. So a stopped
 * scheduler or queue worker only shows here as `degraded`: a new server has
 * run no job yet, and the website serves its farmers without them while
 * somebody looks. `GET /api/health/jobs` is the one that fails for them.
 */
export const HealthReadyAction = new Action({
  name: 'HealthReadyAction',
  description: 'Dependency readiness probe checking SQLite operational store and WAL headroom',
  method: 'GET',

  async handle(request: RequestInstance) {
    const requestId = resolveSafeRequestId((request as unknown as { headers?: Headers | null }).headers)
    const checks: Array<{ name: string, status: 'ok' | 'degraded' | 'fail', critical: boolean, detail?: string }> = []

    try {
      opsKvPing()
      checks.push({ name: 'sqlite_operational_store', status: 'ok', critical: true })
    }
    catch {
      checks.push({ name: 'sqlite_operational_store', status: 'fail', critical: true, detail: 'unavailable' })
    }

    try {
      await db.unsafe('SELECT 1 AS ok')
      checks.push({ name: 'primary_database', status: 'ok', critical: true })
    }
    catch {
      checks.push({ name: 'primary_database', status: 'fail', critical: true, detail: 'unavailable' })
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
    checks.push({
      name: 'sqlite_wal_headroom',
      status: walBytes > 128 * 1024 * 1024 ? 'degraded' : 'ok',
      critical: false,
    })

    const weatherCb = weatherCircuitState()
    checks.push({
      name: 'weather_upstream',
      status: weatherCb.state === 'open' ? 'degraded' : 'ok',
      critical: false,
      detail: weatherCb.state === 'open' ? 'circuit open (offline fallback active)' : 'closed',
    })

    try {
      const background = await backgroundHealth()
      const troubled = background.jobs.filter(job => job.status !== 'ok').map(job => `${job.name} ${job.status}`)
      checks.push({
        name: 'scheduled_jobs',
        status: background.scheduler === 'running' && troubled.length === 0 ? 'ok' : 'degraded',
        critical: false,
        detail: background.scheduler === 'stopped' ? 'the scheduler is not reporting' : troubled.join(', ') || undefined,
      })
      checks.push({
        name: 'queue_worker',
        status: background.queueWorker === 'stopped' ? 'degraded' : 'ok',
        critical: false,
        detail: background.queueWorker === 'stopped' ? 'no queue worker is reporting' : undefined,
      })
    }
    catch {
      checks.push({ name: 'background_work', status: 'degraded', critical: false, detail: 'unknown' })
    }

    const hasFail = checks.some(c => c.status === 'fail')
    const hasDegraded = checks.some(c => c.status === 'degraded')
    const status = hasFail ? 'fail' : hasDegraded ? 'degraded' : 'ok'

    return Response.json({
      ok: !hasFail,
      status,
      checkedAt: new Date().toISOString(),
      checks,
    }, {
      status: hasFail ? 503 : 200,
      headers: {
        'Cache-Control': 'no-store',
        'X-Request-Id': requestId,
      },
    })
  },
})

/**
 * `GET /api/health/jobs`
 *
 * For an outside monitor: answers 503 when background work has stopped, which
 * is when the scheduler or the queue worker is not reporting or a job has
 * missed two runs. Nothing about the deploy depends on it.
 *
 * A job whose last run failed, or that has not come round for the first time
 * yet, is `degraded` and answers 200: one holding's broken webhook fails a
 * watchdog run, and that is not the platform being down.
 */
export const HealthJobsAction = new Action({
  name: 'HealthJobsAction',
  description: 'Background work probe checking the scheduler, its jobs and the queue worker',
  method: 'GET',

  async handle(request: RequestInstance) {
    const requestId = resolveSafeRequestId((request as unknown as { headers?: Headers | null }).headers)
    const headers = { 'Cache-Control': 'no-store', 'X-Request-Id': requestId }
    const checkedAt = new Date().toISOString()
    let background: BackgroundHealth
    try {
      background = await backgroundHealth()
    }
    catch {
      return Response.json({ ok: false, status: 'fail', checkedAt, scheduler: 'unknown', queueWorker: 'unknown', jobs: [] }, { status: 503, headers })
    }

    const ok = background.scheduler === 'running'
      && background.queueWorker !== 'stopped'
      && !background.jobs.some(job => job.status === 'overdue')
    const status = !ok ? 'fail' : background.jobs.some(job => job.status !== 'ok') ? 'degraded' : 'ok'
    return Response.json({ ok, status, checkedAt, ...background }, { status: ok ? 200 : 503, headers })
  },
})

export default HealthReadyAction
