import type { BugHqMonitoringOptions, MonitoringConfig } from '@stacksjs/types'
import { createDatabaseErrorReporter } from '@stacksjs/database/error-reporter'
import { createBugHqReporter } from '@stacksjs/error-handling/bughq'
import { env, initializeIntegration, REMOTE_TELEMETRY_ENVIRONMENTS } from '@stacksjs/env'
import services from './services'

const bughq = {
  key: services.bughq.key,
  dsn: env.BUGHQ_DSN,
  host: services.bughq.url,
  project: env.BUGHQ_PROJECT || services.bughq.project,
  release: env.BUGHQ_RELEASE || undefined,
  environments: REMOTE_TELEMETRY_ENVIRONMENTS,
} satisfies BugHqMonitoringOptions

const bughqInitialization = bughq.key || bughq.dsn
  ? initializeIntegration(bughq, ({ environment }) => createBugHqReporter({ ...bughq, environment }))
  : null

const remoteReporter = bughqInitialization?.initialized
  ? bughqInitialization.value
  : null

/**
 * **Monitoring Configuration**
 *
 * Controls error tracking and BugHQ reporting. Set `BUGHQ_KEY` (via
 * `./buddy hq:connect bughq --env production`) to report production and
 * staging errors. Local, test, and CI processes do not construct the reporter.
 */
export default {
  enabled: true,
  bughq,
  reporters: [
    createDatabaseErrorReporter(),
    ...(remoteReporter ? [remoteReporter] : []),
  ],
} satisfies MonitoringConfig
