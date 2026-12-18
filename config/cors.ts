import { env } from '@stacksjs/env'

const isProd = env.APP_ENV === 'production' || env.APP_ENV === 'prod'

/**
 * CORS Configuration.
 *
 * Pins allowed browser origins to Open Farming instead of leaving wildcard `*`.
 * Localhost origins are only allowed outside production.
 */
export default {
  origin: [
    'https://openfarm.ing',
    'https://www.openfarm.ing',
    ...(isProd ? [] : ['http://localhost:3100', 'http://127.0.0.1:3100', 'http://localhost:3000', 'http://127.0.0.1:3000']),
  ],
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: [
    'Content-Type',
    'Accept',
    'Authorization',
    'X-CSRF-Token',
    'Idempotency-Key',
    'X-Idempotency-Key',
    'Last-Event-ID',
    'X-OpenFarming-Signature',
    'X-OpenFarming-Timestamp',
  ],
  credentials: true,
  maxAge: 600,
}
