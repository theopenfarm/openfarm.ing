import { log } from '@stacksjs/logging'
import { Job } from '@stacksjs/queue'
import { Every } from '@stacksjs/types'
import { ownedHoldingIds, purgeDetachedHoldings } from '../Support/account-erasure/detached'
import { recordScheduledJobHeartbeat } from '../Support/notifications/dispatcher'
import { sweepUnownedStatutoryRecords } from './RunRetentionSweep'

/**
 * Records a law keeps outlive the account that made them: erasure detaches
 * the holding and keeps them (account-erasure/plan.ts). Nobody owns them
 * then, so each goes the day its legal minimum ends (statutory-retention.ts),
 * and the holding goes with its last record. A legal hold stays until
 * somebody releases it.
 */
export default new Job({
  name: 'PurgeDetachedHoldings',
  description: 'Delete the records of detached holdings whose legal retention has ended, and the holdings left with none',
  queue: 'default',
  tries: 2,
  backoff: 60,
  rate: Every.Day,

  async handle() {
    try {
      const now = new Date()
      const holdings = await purgeDetachedHoldings(now)
      const operational = sweepUnownedStatutoryRecords(await ownedHoldingIds(), now.getTime())
      const rows = Object.values(holdings.erased).reduce((sum, n) => sum + n, 0)
      const detail = `${holdings.holdings} detached, ${holdings.deleted} deleted, ${rows} rows and ${operational.purged} operational records removed`
      log.info(`[retention:detached] ${detail}`)
      recordScheduledJobHeartbeat('PurgeDetachedHoldings', 'ok', detail)
      return { ...holdings, operational }
    }
    catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      log.error(`[retention:detached] failed: ${message}`)
      try {
        recordScheduledJobHeartbeat('PurgeDetachedHoldings', 'failed', message.slice(0, 200))
      }
      catch {}
      throw err
    }
  },
})
