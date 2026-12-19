import process from 'node:process'
import { log } from '@stacksjs/logging'
import { evaluateOpenFarmProdPosture } from './security/feature-killswitch'
import { ensureSqliteSafetyPragmas } from './sqlite-pragmas'

/**
 * Shared startup posture and SQLite safety bootstrap for every Open Farming
 * production process (frontend server, loopback API server, scheduler, queue worker).
 */
export async function bootOpenFarmRuntime(options: { enforceProductionPosture?: boolean } = {}): Promise<void> {
  const isProd = (process.env.APP_ENV || process.env.NODE_ENV || '').toLowerCase() === 'production'
  if (options.enforceProductionPosture ?? isProd) {
    const posture = evaluateOpenFarmProdPosture(process.env)
    for (const finding of posture.findings) {
      if (finding.severity === 'critical')
        log.error(`[posture:critical] ${finding.code}: ${finding.message}`)
      else
        log.warn(`[posture:${finding.severity}] ${finding.code}: ${finding.message}`)
    }
    if (!posture.passed) {
      await log.flush()
      process.exit(1)
    }
  }

  await ensureSqliteSafetyPragmas()
}
