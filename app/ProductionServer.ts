import process from 'node:process'
import { startProductionServer } from '@stacksjs/buddy/production-server.js'
import { ensureSqlitePragmas } from './Support/sqlite-pragmas'

process.env.APP_ENV ||= 'production'
process.env.NODE_ENV ||= 'production'

await ensureSqlitePragmas()
await startProductionServer()
