import process from 'node:process'
import { bootOpenFarmRuntime } from './Support/runtime-boot'

process.env.APP_ENV ||= 'production'
process.env.NODE_ENV ||= 'production'

await bootOpenFarmRuntime({ enforceProductionPosture: true })
const apiEntry = '@stacksjs/actions/dist/serve/api.js'
await import(apiEntry)
