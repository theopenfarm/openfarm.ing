import type { QueryBuilderConfig, SupportedDialect } from 'bun-query-builder'
import { env } from '@stacksjs/env'

const dialect = (env.DB_CONNECTION as SupportedDialect) || 'sqlite'
const isProd = env.APP_ENV === 'production' || env.APP_ENV === 'prod'
const queryLoggingEnabled = env.DB_QUERY_LOGGING_ENABLED === true || String(env.DB_QUERY_LOGGING_ENABLED) === 'true'

// For SQLite, use file path; for other databases, use connection params
const databaseConfig = dialect === 'sqlite'
  ? { database: env.DB_DATABASE_PATH || 'database/stacks.sqlite' }
  : {
      database: env.DB_DATABASE || 'stacks',
      username: env.DB_USERNAME || '',
      password: env.DB_PASSWORD || '',
      host: env.DB_HOST || 'localhost',
      port: env.DB_PORT || 5432,
    }

export default {
  verbose: !isProd && queryLoggingEnabled,
  dialect,
  snapshotDir: '.qb',
  database: databaseConfig,
  timestamps: {
    createdAt: 'created_at',
    updatedAt: 'updated_at',
    defaultOrderColumn: 'created_at',
  },
  pagination: {
    defaultPerPage: 25,
    cursorColumn: 'id',
  },
  aliasing: {
    relationColumnAliasFormat: 'table_column',
  },
  relations: {
    foreignKeyFormat: 'singularParent_id',
    maxDepth: 10,
    maxEagerLoad: 50,
    detectCycles: true,
  },
  transactionDefaults: {
    retries: 2,
    isolation: dialect === 'sqlite' ? 'serializable' : 'read committed',
    sqlStates: dialect === 'sqlite' ? [] : ['40001', '40P01'],
    backoff: {
      baseMs: 50,
      factor: 2,
      maxMs: 2000,
      jitter: true,
    },
  },
  sql: {
    randomFunction: 'RANDOM()',
    ...(dialect === 'sqlite'
      ? {}
      : {
          sharedLockSyntax: 'FOR SHARE',
          jsonContainsMode: 'operator',
        }),
  },
  features: {
    distinctOn: dialect === 'postgres',
  },
  debug: {
    captureText: !isProd && queryLoggingEnabled,
  },
  hooks: {},
  softDeletes: {
    // Enabled so the ORM read path (find/where/all) excludes `deleted_at`
    // rows by default — matching what the auto-CRUD REST routes already do
    // manually. With this off, a soft-deleted (banned/GDPR-erased) row stayed
    // fully visible and authenticatable through every hand-written ORM query.
    // Per-model behavior is still gated by the `useSoftDeletes` trait; models
    // without a `deleted_at` column are unaffected. Use `withTrashed()` to
    // opt back in to deleted rows for a given query.
    enabled: true,
    column: 'deleted_at',
    defaultFilter: true,
  },
  /*
   * `Partial`, not the bare config type.
   *
   * `QueryBuilderConfig` is the RESOLVED shape the library reads after merging
   * its own defaults, so every field on it is required. Annotating an app
   * config with it means any field the library adds upstream becomes a compile
   * error here until somebody restates a value the app has no opinion about -
   * which is exactly what happened with `migrationDir`, and what
   * bun-query-builder's own `defineConfig` docs warn against. `setConfig()`
   * has always taken a partial, so this matches what the library accepts.
   */
} satisfies Partial<QueryBuilderConfig>
