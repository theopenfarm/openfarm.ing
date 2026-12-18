import { statSync } from 'node:fs'
import { Action } from '@stacksjs/actions'
import { db } from '@stacksjs/database'
import { resolveSafeRequestId } from '../../Middleware/RequestCorrelation'
import { weatherCircuitState } from '../../Support/agronomy/weather-provider'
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
      if (typeof (db as any).unsafe === 'function')
        await (db as any).unsafe('SELECT 1 AS ok').execute()
      else if (typeof (db as any).selectFrom === 'function')
        await (db as any).selectFrom('farms').select(['id']).limit(1).execute()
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

export default HealthReadyAction
