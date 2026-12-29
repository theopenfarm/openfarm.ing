import { test } from 'bun:test'
import { runPrivateDatabaseFixture } from '../support/private-database'

test('Stripe tree checkout provisions the customer, reserves once and fails closed', async () => {
  await runPrivateDatabaseFixture('Tree checkout', 'tests/fixtures/tree-stripe.ts', 'tree-stripe', {
    APP_URL: 'http://localhost',
    STRIPE_SECRET_KEY: 'sk_test_tree_fixture',
    STRIPE_WEBHOOK_SECRET: 'whsec_tree_fixture',
  })
}, 120_000)
