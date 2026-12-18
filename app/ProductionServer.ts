import process from 'node:process'
import { startProductionServer } from '@stacksjs/buddy/production-server.js'
import { log } from '@stacksjs/logging'
import { evaluateOpenFarmProdPosture } from './Support/security/feature-killswitch'
import { ensureSqlitePragmas } from './Support/sqlite-pragmas'

process.env.APP_ENV ||= 'production'
process.env.NODE_ENV ||= 'production'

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

await ensureSqlitePragmas()
await startProductionServer()
