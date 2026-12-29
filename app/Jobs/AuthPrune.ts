import { deleteExpiredTokens, deleteRevokedTokens, pruneExpiredAuthArtifacts, pruneOAuthAuthorizationArtifacts } from '@stacksjs/auth'
import { log } from '@stacksjs/logging'
import { Job } from '@stacksjs/queue'
import { Every } from '@stacksjs/types'
import { timeLimit } from '../Support/job-time-limit'
import { recordScheduledJobHeartbeat } from '../Support/notifications/dispatcher'
import { recordScheduledJobFailure } from '../Support/notifications/job-failure'
import { PASSWORD_LINK_HOURS } from '../Support/staff-password-link'

const KEEP_REVOKED_DAYS = 7

/**
 * Deletes sign-in records that are over: tokens, codes and links.
 *
 * The framework does the same every night, unless the app schedules a job with
 * this name. Its own run deletes every password link an hour after it was
 * sent, whatever its end says, so a link that lasts two days was dead by the
 * morning. Here links stay as long as the longest one lasts. A shorter one
 * that has ended is refused all the same.
 */
export default new Job({
  name: 'AuthPrune',
  description: 'Delete expired sign-in tokens, codes and links',
  queue: 'default',
  tries: 3,
  backoff: 60,
  rate: Every.Day,
  middleware: [timeLimit(30)],

  async handle() {
    try {
      const consumedRetentionMs = KEEP_REVOKED_DAYS * 86_400_000
      const expired = await deleteExpiredTokens()
      const revoked = await deleteRevokedTokens(KEEP_REVOKED_DAYS)
      const oauth = await pruneOAuthAuthorizationArtifacts({ consumedRetentionMs })
      const artifacts = await pruneExpiredAuthArtifacts({ consumedRetentionMs, passwordResetTtlMinutes: PASSWORD_LINK_HOURS * 60 })
      const total = expired + revoked + oauth.authorizationRequests + oauth.authorizationCodes + artifacts.total
      if (total > 0)
        log.info(`[auth] deleted ${total} expired sign-in record(s)`)
      recordScheduledJobHeartbeat('AuthPrune', 'ok', `${total} deleted`)
    }
    catch (error) {
      recordScheduledJobFailure('AuthPrune', 'auth', error)
      throw error
    }
  },
})
