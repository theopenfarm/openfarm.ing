import { mail } from '@stacksjs/email'
import { log } from '@stacksjs/logging'
import { Job } from '@stacksjs/queue'
import { composeWeeklyHoldingDigest } from '../Mail/WeeklyHoldingDigest'
import Farm from '../Models/Farm'
import TreatmentMap from '../Models/TreatmentMap'
import { computeSustainabilityLedger } from '../Support/agronomy/sustainability'
import { detectionsFor, fieldsFor, flightsFor } from '../Support/dashboard'
import { recordScheduledJobHeartbeat } from '../Support/notifications/dispatcher'
import { securityOverviewFor } from '../Support/security/incidents'
import { auditSecurityExpiries } from '../Support/security/insurance'

/**
 * Monday-morning Weekly Holding Executive Digest Job.
 *
 * Composes and delivers each owned holding's operations, herbicide savings,
 * security mode, and permit/battery expiry summary and records its heartbeat
 * for OpenMetrics.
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
    catch (error) {
      const msg = error instanceof Error ? error.message : String(error)
      log.error(`[digest] failed to load holdings: ${msg}`)
      recordScheduledJobHeartbeat('SendWeeklyHoldingDigest', 'failed', `load_farms_error: ${msg.slice(0, 120)}`)
      return { composedCount: 0, sentCount: 0 }
    }

    const weekLabel = new Date().toISOString().slice(0, 10)
    let composedCount = 0
    let sentCount = 0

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
      const completedFlights = flights.filter(f => f.status === 'complete')
      const missionIds = completedFlights.map(f => f.id).filter(id => Number.isSafeInteger(id) && id > 0)
      let treatedHectares = 0
      if (missionIds.length > 0) {
        try {
          const maps = await TreatmentMap.whereIn('mission_id', missionIds).get() as any[]
          treatedHectares = Math.round(maps.reduce((sum, tm) => sum + Number(tm.treated_hectares ?? 0), 0) * 10) / 10
        }
        catch {}
      }

      const totalHa = Math.max(1, fields.reduce((acc, f) => acc + Number(f.hectares ?? 0), 0))
      const scoutedHa = Math.round(completedFlights.reduce((acc, f) => acc + Number(f.hectares ?? 0), 0) * 10) / 10
      const ledger = computeSustainabilityLedger({
        farmName: String(farm.name ?? `Holding #${farmId}`),
        totalHectares: totalHa,
        scoutedHectares: scoutedHa > 0 ? scoutedHa : totalHa,
        treatedHectares,
        detectionsTotal: detections.length,
        detectionsTreated: detections.filter(d => d.status === 'treated').length,
        seasonNitrogenKgHa: 0,
      })

      let recipientEmail = ''
      let recipientName = 'Farm Operator'
      try {
        const owner = await User.find(Number(farm.user_id)) as { email?: string, name?: string } | null
        if (owner?.email)
          recipientEmail = String(owner.email).trim()
        if (owner?.name)
          recipientName = String(owner.name).trim()
      }
      catch {}

      const expiries = auditSecurityExpiries(overview).map(w => w.message)
      const digest = composeWeeklyHoldingDigest({
        recipientName,
        farmName: String(farm.name ?? `Holding #${farmId}`),
        weekLabel,
        flightsCompleted: completedFlights.length,
        openDetections: detections.filter(d => d.status === 'open').length,
        herbicideSavedLitres: ledger.herbicideSavedLitres,
        inputCostSavedEur: ledger.inputCostSavedEur,
        securityMode: overview.mode,
        openSecurityIncidents: overview.metrics.openIncidents,
        expiryWarnings: expiries,
        dashboardUrl: `https://openfarm.ing/dashboard?farm=${farmId}`,
      })
      composedCount += 1

      if (recipientEmail && process.env.NODE_ENV !== 'test' && process.env.BUN_ENV !== 'test') {
        try {
          await mail.send({
            to: recipientEmail,
            subject: digest.subject,
            text: digest.text,
            html: digest.html,
          })
          sentCount += 1
        }
        catch (err) {
          log.warn(`[digest] failed sending digest to farm ${farmId}: ${err instanceof Error ? err.message : String(err)}`)
        }
      }
      else {
        log.info(`[digest] composed weekly digest "${digest.subject}"`)
      }
    }

    recordScheduledJobHeartbeat('SendWeeklyHoldingDigest', 'ok', `${composedCount} composed, ${sentCount} sent`)
    return { composedCount, sentCount }
  },
})
