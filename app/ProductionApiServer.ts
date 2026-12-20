import process from 'node:process'
import { bootOpenFarmRuntime } from './Support/runtime-boot'

process.env.APP_ENV ||= 'production'
process.env.NODE_ENV ||= 'production'

await bootOpenFarmRuntime({ enforceProductionPosture: true })
// The package's exports map serves `./*` from `./dist/*.js`, so the public
// subpath is `serve/api`; `dist/serve/api.js` does not resolve. A variable,
// so the bundler leaves the import to run time with --packages=external.
const apiEntry = '@stacksjs/actions/serve/api'
await import(apiEntry)
