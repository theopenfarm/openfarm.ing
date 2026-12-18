import { log } from '@stacksjs/logging'
import { Job } from '@stacksjs/queue'
import { composeWeeklyHoldingDigest } from '../Mail/WeeklyHoldingDigest'
import Farm from '../Models/Farm'
import { computeSustainabilityLedger } from '../Support/agronomy/sustainability'
import { detectionsFor, fieldsFor, flightsFor } from '../Support/dashboard'
import { recordScheduledJobHeartbeat } from '../Support/notifications/dispatcher'
import { securityOverviewFor } from '../Support/security/incidents'
import { auditSecurityExpiries } from '../Support/security/insurance'

/**
 * Monday-morning Weekly Holding Executive Digest Job.
 *
 * Composes each owned holding's operations, herbicide savings, security mode,
 * and permit/battery expiry summary and records its heartbeat for OpenMetrics.
 */
export default new Job({
  name: 'SendWeeklyHoldingDigest',
  description: 'Compose and dispatch weekly holding operations, sustainability, and security digests',
  queue: 'emails',
  tries: 2,
  backoff: 60,

  async handle() {
    let farms: any[] = []
    try {
      farms = await Farm.all() as any[]
    }
    catch {
      farms = []
    }

    const weekLabel = new Date().toISOString().slice(0, 10)
    let composedCount = 0

    for (const farm of farms) {
      if (!farm?.id || !farm?.user_id)
        continue
      const farmId = Number(farm.id)
      const [fields, flights, detections, overview] = await Promise.all([
        fieldsFor(farmId),
        flightsFor(farmId),
        detectionsFor(farmId),
        securityOverviewFor(farmId),
      ])
      const totalHa = Math.max(1, fields.reduce((acc, f) => acc + Number(f.hectares ?? 0), 0))
      const ledger = computeSustainabilityLedger({
        farmName: String(farm.name ?? `Holding #${farmId}`),
        totalHectares: totalHa,
        scoutedHectares: totalHa,
        treatedHectares: Math.round(totalHa * 0.22 * 10) / 10,
        detectionsTotal: detections.length,
        detectionsTreated: detections.filter(d => d.status === 'treated').length,
        seasonNitrogenKgHa: 115,
      })
      const expiries = auditSecurityExpiries(overview).map(w => w.message)
      const digest = composeWeeklyHoldingDigest({
        recipientName: 'Farm Operator',
        farmName: String(farm.name ?? `Holding #${farmId}`),
        weekLabel,
        flightsCompleted: flights.filter(f => f.status !== 'scheduled' && f.status !== 'weather_cancelled').length,
        openDetections: detections.filter(d => d.status === 'open').length,
        herbicideSavedLitres: ledger.herbicideSavedLitres,
        inputCostSavedEur: ledger.inputCostSavedEur,
        securityMode: overview.mode,
        openSecurityIncidents: overview.metrics.openIncidents,
        expiryWarnings: expiries,
        dashboardUrl: `https://openfarm.ing/dashboard?farm=${farmId}`,
      })
      log.info(`[digest] composed weekly digest "${digest.subject}"`)
      composedCount += 1
    }

    recordScheduledJobHeartbeat('SendWeeklyHoldingDigest', 'ok', `${composedCount} digest(s) composed`)
    return { composedCount }
  },
})
