import process from 'node:process'
import { startProductionServer } from '@stacksjs/buddy/production-server.js'
import { keepRateLimitsAcrossRestarts } from './Support/rate-limit-store'
import { bootOpenFarmRuntime } from './Support/runtime-boot'

process.env.APP_ENV ||= 'production'
process.env.NODE_ENV ||= 'production'

await bootOpenFarmRuntime({ enforceProductionPosture: true })
keepRateLimitsAcrossRestarts()
await startProductionServer()
