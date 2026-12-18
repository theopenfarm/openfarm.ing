import type { LogHqLoggingOptions, LoggingConfig } from '@stacksjs/types'
import { env, initializeIntegration, REMOTE_TELEMETRY_ENVIRONMENTS } from '@stacksjs/env'
import { createLogHqTransport } from '@stacksjs/logging/loghq'
import { storagePath } from '@stacksjs/path'
import services from './services'

const loghq = {
  key: services.loghq.key,
  baseUrl: services.loghq.url,
  project: env.LOGHQ_PROJECT || services.loghq.project || env.APP_NAME,
  level: 'info',
  environments: REMOTE_TELEMETRY_ENVIRONMENTS,
} satisfies LogHqLoggingOptions

const loghqInitialization = loghq.key
  ? initializeIntegration(loghq, ({ environment }) => createLogHqTransport({ ...loghq, environment }))
  : null

const remoteTransport = loghqInitialization?.initialized
  ? loghqInitialization.value
  : null

/**
 * **Logging Configuration**
 *
 * Structured logs ship to LogHQ in production and staging when `LOGHQ_KEY` is
 * set (via `./buddy hq:connect loghq --env production`). Local, test, and CI
 * processes stay local.
 */
export default {
  logsPath: storagePath('logs/stacks.log'),
  deploymentsPath: storagePath('logs/deployments.log'),
  loghq,
  transports: remoteTransport ? [remoteTransport] : [],
  scrub: {
    keys: ['password', 'token', 'authorization', 'cookie', 'secret', 'apiKey', 'privateKey', 'pin', 'duress'],
  },
} satisfies LoggingConfig
