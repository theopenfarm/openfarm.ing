/**
 * CORS Configuration.
 *
 * Pins allowed browser origins to Open Farming instead of leaving wildcard `*`.
 */
export default {
  origin: [
    'https://openfarm.ing',
    'https://www.openfarm.ing',
    'http://localhost:3100',
    'http://127.0.0.1:3100',
  ],
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Accept', 'Authorization', 'X-CSRF-Token'],
  credentials: true,
  maxAge: 600,
}
