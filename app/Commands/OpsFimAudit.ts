import process from 'node:process'
import { defineCommand, log } from '@stacksjs/cli'
import { snapshotCriticalConfigFim } from '../Support/security/log-fim-guard'

export default defineCommand({
  name: 'ops:fim-audit',
  description: 'Compute SHA-256 File-Integrity Monitor (FIM) digests over critical security configs, gates, and middleware',

  async handle() {
    try {
      const snap = snapshotCriticalConfigFim()
      for (const [path, digest] of Object.entries(snap.files)) {
        log.info(`[ops:fim-audit] ${path} sha256=${digest.slice(0, 16)}...`)
      }
      if (snap.missingFiles.length > 0) {
        log.error(`[ops:fim-audit] Missing critical file(s): ${snap.missingFiles.join(', ')}`)
        process.exitCode = 1
      }
      log.info(`[ops:fim-audit] Checked ${snap.fileCount} critical file(s), baseline=${snap.baselineDigestSha256.slice(0, 20)}...`)
    }
    catch (error) {
      log.error(`[ops:fim-audit] Fatal error: ${error instanceof Error ? error.message : String(error)}`)
      process.exitCode = 1
    }
    finally {
      await log.flush()
    }
  },
})
