import type { EnvConfig } from '@stacksjs/env'
import { schema } from '@stacksjs/validation'

/**
 * **Env Configuration & Validations**
 *
 * This configuration defines all of your Env validations. Because Stacks is fully-typed, you
 * may hover any of the options below and the definitions will be provided. In case you
 * have any questions, feel free to reach out via Discord or GitHub Discussions.
 */
export default {
  APP_NAME: {
    validation: schema.string(),
    default: 'Open Farming',
  },

  APP_ENV: {
    validation: schema.enum(['local', 'dev', 'development', 'stage', 'staging', 'prod', 'production', 'test']),
    default: 'local',
  },

  APP_KEY: {
    validation: schema.string(),
    default: '',
  },

  ANALYTICSHQ_URL: {
    validation: schema.string(),
    default: '',
  },

  ANALYTICSHQ_SITE_ID: {
    validation: schema.string(),
    default: '',
  },

  ANALYTICSHQ_READ_KEY: {
    validation: schema.string(),
    default: '',
  },

  BUGHQ_HOST: {
    validation: schema.string(),
    default: '',
  },

  BUGHQ_KEY: {
    validation: schema.string(),
    default: '',
  },

  BUGHQ_READ_KEY: {
    validation: schema.string(),
    default: '',
  },

  BUGHQ_PROJECT_ID: {
    validation: schema.string(),
    default: '',
  },

  BUGHQ_DSN: {
    validation: schema.string(),
    default: '',
  },

  BUGHQ_PROJECT: {
    validation: schema.string(),
    default: '',
  },

  BUGHQ_RELEASE: {
    validation: schema.string(),
    default: '',
  },

  LOGHQ_BASE_URL: {
    validation: schema.string(),
    default: '',
  },

  LOGHQ_KEY: {
    validation: schema.string(),
    default: '',
  },

  LOGHQ_READ_KEY: {
    validation: schema.string(),
    default: '',
  },

  LOGHQ_PROJECT_ID: {
    validation: schema.string(),
    default: '',
  },

  LOGHQ_PROJECT: {
    validation: schema.string(),
    default: '',
  },

  STATUSHQ_URL: {
    validation: schema.string(),
    default: '',
  },

  STATUSHQ_KEY: {
    validation: schema.string(),
    default: '',
  },

  STATUSHQ_READ_KEY: {
    validation: schema.string(),
    default: '',
  },

  COMMSHQ_URL: {
    validation: schema.string(),
    default: '',
  },

  COMMSHQ_KEY: {
    validation: schema.string(),
    default: '',
  },

  COMMSHQ_READ_KEY: {
    validation: schema.string(),
    default: '',
  },

  PORT: {
    validation: schema.number(),
    default: 3000,
  },

  PORT_BACKEND: {
    validation: schema.number(),
    default: 3001,
  },

  PORT_ADMIN: {
    validation: schema.number(),
    default: 3002,
  },

  PORT_LIBRARY: {
    validation: schema.number(),
    default: 3003,
  },

  PORT_DESKTOP: {
    validation: schema.number(),
    default: 3004,
  },

  PORT_EMAIL: {
    validation: schema.number(),
    default: 3005,
  },
  PORT_DOCS: {
    validation: schema.number(),
    default: 3006,
  },

  PORT_INSPECT: {
    validation: schema.number(),
    default: 3007,
  },

  PORT_API: {
    validation: schema.number(),
    default: 3008,
  },

  PORT_SYSTEM_TRAY: {
    validation: schema.number(),
    default: 3009,
  },

  APP_MAINTENANCE: {
    validation: schema.boolean(),
    default: false,
  },

  APP_MAINTENANCE_SECRET: {
    validation: schema.string(),
    default: '',
  },

  APP_COMING_SOON: {
    validation: schema.boolean(),
    default: false,
  },

  APP_COMING_SOON_SECRET: {
    validation: schema.string(),
    default: '',
  },

  DEBUG: {
    validation: schema.boolean(),
    default: false,
  },

  API_PREFIX: {
    validation: schema.string(),
    default: '/api',
  },

  DOCS_PREFIX: {
    validation: schema.string(),
    default: '/docs',
  },

  DB_CONNECTION: {
    validation: schema.enum(['mysql', 'sqlite', 'postgres']),
    default: 'sqlite',
  },

  DB_DATABASE_PATH: {
    validation: schema.string(),
    default: 'database/stacks.sqlite',
  },

  // Nightly database backups (config/database.ts `backups`).
  DB_BACKUP_DIR: {
    validation: schema.string(),
    default: '',
  },

  DB_BACKUP_DESTINATION: {
    validation: schema.string(),
    default: '',
  },

  DB_BACKUP_KEY: {
    validation: schema.string(),
    default: '',
  },

  // Who gets operational alerts (config/notification.ts `alerts`).
  OPS_ALERT_EMAIL: {
    validation: schema.string(),
    default: '',
  },

  DB_QUERY_LOGGING_ENABLED: {
    validation: schema.boolean(),
    default: false,
  },

  DB_HOST: {
    validation: schema.string(),
    default: 'localhost',
  },

  DB_PORT: {
    validation: schema.number(),
    default: 5432,
  },

  AWS_ACCOUNT_ID: {
    validation: schema.string(),
    default: '',
  },

  AWS_ACCESS_KEY_ID: {
    validation: schema.string(),
    default: '',
  },

  AWS_SECRET_ACCESS_KEY: {
    validation: schema.string(),
    default: '',
  },

  AWS_DEFAULT_REGION: {
    validation: schema.string(),
    default: '',
  },

  AWS_DEFAULT_PASSWORD: {
    validation: schema.string(),
    default: '',
  },

  MAIL_MAILER: {
    validation: schema.enum(['commshq', 'stacks-mail', 'ses', 'sendgrid', 'mailgun', 'mailtrap', 'smtp', 'postmark', 'sendmail', 'log', 'capture']),
    default: 'ses',
  },

  MAIL_HOST: {
    validation: schema.string(),
    default: '',
  },

  MAIL_PORT: {
    validation: schema.number(),
    default: 1025,
  },

  MAIL_USERNAME: {
    validation: schema.string(),
    default: '',
  },

  MAIL_PASSWORD: {
    validation: schema.string(),
    default: '',
  },

  MAIL_FROM_ADDRESS: {
    validation: schema.string(),
    default: '',
  },

  SEARCH_ENGINE_DRIVER: {
    validation: schema.enum(['meilisearch', 'algolia', 'typesense']),
    default: 'meilisearch',
  },

  STRIPE_SECRET_KEY: {
    validation: schema.string(),
    default: '',
  },

  STRIPE_WEBHOOK_SECRET: {
    validation: schema.string(),
    default: '',
  },

  STRIPE_PUBLISHABLE_KEY: {
    validation: schema.string(),
    default: '',
  },

  MEILISEARCH_HOST: {
    validation: schema.string(),
    default: '',
  },

  MEILISEARCH_KEY: {
    validation: schema.string(),
    default: '',
  },

  FRONTEND_APP_ENV: {
    validation: schema.enum(['development', 'staging', 'production']),
    default: 'development',
  },

  FRONTEND_APP_URL: {
    validation: schema.string(),
    default: '',
  },
} satisfies EnvConfig
