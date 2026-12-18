import process from 'node:process'
import { startProductionServer } from '@stacksjs/buddy/production-server.js'
import { log } from '@stacksjs/logging'
import { evaluateOpenFarmProdPosture } from './Support/security/feature-killswitch'
import { ensureSqlitePragmas } from './Support/sqlite-pragmas'

process.env.APP_ENV ||= 'production'
process.env.NODE_ENV ||= 'production'

const posture = evaluateOpenFarmProdPosture(process.env)
for (const finding of posture.findings)
  log.warn(`[posture:${finding.severity}] ${finding.code}: ${finding.message}`)

await ensureSqlitePragmas()
await startProductionServer()
