import type { GateUser } from '@stacksjs/auth'
import { Buffer } from 'node:buffer'
import { timingSafeEqual } from 'node:crypto'
import { statSync } from 'node:fs'
import { Action } from '@stacksjs/actions'
import { gates } from '../../Gates'
import { weatherCircuitState } from '../../Support/agronomy/weather-provider'
import { activeApiKeyCount } from '../../Support/integrations/scoped-keys'
import { activeWebhookCount, webhookFailureCounter } from '../../Support/integrations/webhooks'
import { scheduledJobHealth } from '../../Support/notifications/dispatcher'
import { holdingSseSubscriberCount } from '../../Support/realtime/stream-hub'
import { bulkheadRejectedTotal } from '../../Support/security/abac-bulkhead'
import { activeBreakGlassCount } from '../../Support/security/breakglass-dlp'
import { totalCanaryTriggers } from '../../Support/security/canary-mtls'
import { isProductionEnv } from '../../Support/security/key-material'
import { totalKeyTransparencyEpochs } from '../../Support/security/shamir-key-transparency'
import { evaluatePlatformSlo, quotaThrottledTotal } from '../../Support/security/slo-quota'
import { userFromNativeRequest } from '../../Support/session'
import { opsKvCount, resolveSqliteWalPath } from '../../Support/sqlite-kv'

function hasValidScrapeBearer(headers: Headers | undefined, expectedToken: string): boolean {
  const auth = headers?.get?.('authorization')?.trim() ?? ''
  if (!/^bearer\s+/i.test(auth))
    return false
  const presented = auth.replace(/^bearer\s+/i, '').trim()
  const a = Buffer.from(presented, 'utf8')
  const b = Buffer.from(expectedToken, 'utf8')
  return a.length === b.length && timingSafeEqual(a, b)
}

function sqliteWalBytes(): number {
  const walPath = resolveSqliteWalPath()
  if (!walPath)
    return 0
  try {
    return statSync(walPath).size
  }
  catch {
    return 0
  }
}

/**
 * `GET /api/health/metrics`
 *
 * Sanitized OpenMetrics / Prometheus operational health endpoint exposing
 * process uptime, memory footprint, SSE subscribers, circuit-breaker state,
 * webhook failures, SQLite WAL size, and scheduled job heartbeats.
 */
export default new Action({
  name: 'HealthMetricsAction',
  description: 'Return sanitized OpenMetrics health and scheduled job heartbeat telemetry',
  method: 'GET',

  async handle(request: RequestInstance) {
    const scrapeToken = String(process.env.METRICS_SCRAPE_TOKEN ?? '').trim()
    const isProd = isProductionEnv()
    if (scrapeToken || isProd) {
      const headers = (request as unknown as { headers?: Headers }).headers
      const bearerOk = scrapeToken.length > 0 && hasValidScrapeBearer(headers, scrapeToken)
      if (!bearerOk) {
        const farmer = await userFromNativeRequest(request as unknown as { headers: Headers })
        const isAdmin = farmer?.id ? await gates['access-admin']({ id: farmer.id, email: farmer.email } as unknown as GateUser) : false
        if (!isAdmin) {
          return new Response('Unauthorized', {
            status: 401,
            headers: { 'Cache-Control': 'no-store', 'WWW-Authenticate': 'Bearer realm="metrics"' },
          })
        }
      }
    }

    const heartbeats = scheduledJobHealth()
    const mem = process.memoryUsage()
    const uptimeSec = Math.round(process.uptime())
    const sseSubs = holdingSseSubscriberCount()
    const weatherCb = weatherCircuitState()
    const webhookFails = webhookFailureCounter()
    const walBytes = sqliteWalBytes()
    const apiKeysActive = activeApiKeyCount()
    const webhooksActive = activeWebhookCount()
    const kvRows = opsKvCount()
    const slo = evaluatePlatformSlo()
    const canaryTriggers = totalCanaryTriggers()
    const jitActive = activeBreakGlassCount()
    const quotaThrottled = quotaThrottledTotal()
    const bulkheadRejected = bulkheadRejectedTotal()
    const ktEpochs = totalKeyTransparencyEpochs()

    if (String(request.get('format') ?? '').toLowerCase() === 'json') {
      return Response.json({
        ok: true,
        uptimeSeconds: uptimeSec,
        rssBytes: mem.rss,
        heapUsedBytes: mem.heapUsed,
        sseSubscribers: sseSubs,
        weatherCircuitOpen: weatherCb.state === 'open',
        webhookFailuresTotal: webhookFails,
        sqliteWalBytes: walBytes,
        apiKeysActive,
        webhooksActive,
        sqliteStoreRows: kvRows,
        slo,
        canaryTriggersTotal: canaryTriggers,
        jitElevationsActive: jitActive,
        quotaThrottledTotal: quotaThrottled,
        bulkheadRejectedTotal: bulkheadRejected,
        keyTransparencyEpochsTotal: ktEpochs,
        jobHeartbeats: heartbeats,
      }, { headers: { 'Cache-Control': 'no-store' } })
    }

    const lines = [
      '# HELP openfarming_uptime_seconds Process uptime in seconds',
      '# TYPE openfarming_uptime_seconds gauge',
      `openfarming_uptime_seconds ${uptimeSec}`,
      '# HELP openfarming_rss_bytes Resident set memory size in bytes',
      '# TYPE openfarming_rss_bytes gauge',
      `openfarming_rss_bytes ${mem.rss}`,
      '# HELP openfarming_sse_subscribers Active authenticated SSE holding streams',
      '# TYPE openfarming_sse_subscribers gauge',
      `openfarming_sse_subscribers ${sseSubs}`,
      '# HELP openfarming_circuit_breaker_open Whether an external dependency circuit breaker is open (1=open, 0=closed)',
      '# TYPE openfarming_circuit_breaker_open gauge',
      `openfarming_circuit_breaker_open{dependency="weather"} ${weatherCb.state === 'open' ? 1 : 0}`,
      '# HELP openfarming_webhook_failures_total Cumulative outbound webhook delivery failures since boot',
      '# TYPE openfarming_webhook_failures_total counter',
      `openfarming_webhook_failures_total ${webhookFails}`,
      '# HELP openfarming_sqlite_wal_bytes Current SQLite WAL file size in bytes',
      '# TYPE openfarming_sqlite_wal_bytes gauge',
      `openfarming_sqlite_wal_bytes ${walBytes}`,
      '# HELP openfarming_api_keys_active Active holding-scoped machine API keys',
      '# TYPE openfarming_api_keys_active gauge',
      `openfarming_api_keys_active ${apiKeysActive}`,
      '# HELP openfarming_webhooks_active Active outbound webhook subscriptions',
      '# TYPE openfarming_webhooks_active gauge',
      `openfarming_webhooks_active ${webhooksActive}`,
      '# HELP openfarming_sqlite_store_rows Persisted operational KV store rows',
      '# TYPE openfarming_sqlite_store_rows gauge',
      `openfarming_sqlite_store_rows ${kvRows}`,
      '# HELP openfarming_slo_error_budget_remaining Remaining rolling SLO error budget percentage (0-100)',
      '# TYPE openfarming_slo_error_budget_remaining gauge',
      `openfarming_slo_error_budget_remaining ${slo.errorBudgetRemainingPct}`,
      '# HELP openfarming_slo_burn_rate Current SLO error-budget burn rate multiplier',
      '# TYPE openfarming_slo_burn_rate gauge',
      `openfarming_slo_burn_rate ${slo.burnRate}`,
      '# HELP openfarming_canary_triggers_total Cumulative honey-token canary tripwire activations',
      '# TYPE openfarming_canary_triggers_total counter',
      `openfarming_canary_triggers_total ${canaryTriggers}`,
      '# HELP openfarming_jit_elevations_active Active time-boxed JIT break-glass elevation grants',
      '# TYPE openfarming_jit_elevations_active gauge',
      `openfarming_jit_elevations_active ${jitActive}`,
      '# HELP openfarming_quota_throttled_total Cumulative tenant quota throttle events',
      '# TYPE openfarming_quota_throttled_total counter',
      `openfarming_quota_throttled_total ${quotaThrottled}`,
      '# HELP openfarming_bulkhead_rejected_total Cumulative upstream bulkhead load-shedding rejections',
      '# TYPE openfarming_bulkhead_rejected_total counter',
      `openfarming_bulkhead_rejected_total ${bulkheadRejected}`,
      '# HELP openfarming_key_transparency_epochs Total append-only Key Transparency epochs recorded',
      '# TYPE openfarming_key_transparency_epochs gauge',
      `openfarming_key_transparency_epochs ${ktEpochs}`,
      '# HELP openfarming_job_heartbeat_ok Latest scheduled job status (1=ok, 0=failed or never run)',
      '# TYPE openfarming_job_heartbeat_ok gauge',
      ...heartbeats.map(h => `openfarming_job_heartbeat_ok{job="${metricLabel(h.jobName)}"} ${h.status === 'ok' ? 1 : 0}`),
      '# HELP openfarming_job_heartbeat_last_run_timestamp_seconds When each scheduled job last reported, as a Unix time',
      '# TYPE openfarming_job_heartbeat_last_run_timestamp_seconds gauge',
      ...heartbeats.filter(h => h.lastRunAt && Number.isFinite(Date.parse(h.lastRunAt))).map(h => `openfarming_job_heartbeat_last_run_timestamp_seconds{job="${metricLabel(h.jobName)}"} ${Math.floor(Date.parse(h.lastRunAt!) / 1000)}`),
      '# HELP openfarming_job_heartbeat_stale 1 when a job has not reported for twice its schedule, or never has',
      '# TYPE openfarming_job_heartbeat_stale gauge',
      ...heartbeats.map(h => `openfarming_job_heartbeat_stale{job="${metricLabel(h.jobName)}"} ${h.stale ? 1 : 0}`),
      '',
    ]

    return new Response(lines.join('\n'), {
      status: 200,
      headers: {
        'Content-Type': 'text/plain; version=0.0.4; charset=utf-8',
        'Cache-Control': 'no-store',
      },
    })
  },
})

function metricLabel(jobName: string): string {
  return jobName.replace(/[^\w-]/g, '')
}
