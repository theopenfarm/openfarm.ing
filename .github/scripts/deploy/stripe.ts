import process from 'node:process'

export const stripeReceiver = 'https://openfarm.ing/api/payments/webhooks/stripe'
const events = [
  'checkout.session.completed',
  'checkout.session.expired',
  'customer.subscription.updated',
  'customer.subscription.deleted',
  'invoice.paid',
  'invoice.payment_failed',
]

interface Endpoint {
  url: string
  status: string
  livemode: boolean
  enabled_events: string[]
}

export function acceptsTreeEvents(endpoint: Endpoint): boolean {
  return endpoint.url === stripeReceiver && endpoint.livemode && endpoint.status === 'enabled'
    && (endpoint.enabled_events.includes('*') || events.every(name => endpoint.enabled_events.includes(name)))
}

export function hasTreeCredentials(key: string, secret: string): boolean {
  if (!key && !secret)
    return false
  if (!/^(?:sk|rk)_live_[a-zA-Z0-9]+$/.test(key) || !/^whsec_[a-zA-Z0-9]+$/.test(secret))
    throw new Error('Tree payments require both a live Stripe API key and the endpoint signing secret.')
  return true
}

// Never print the Stripe error object or the outgoing request headers.
async function verifyMerchant(): Promise<void> {
  let ready = false
  let receiver = false
  try {
    const { stripe } = await import('@stacksjs/payments')
    const account = await stripe.accounts.retrieveCurrent()
    ready = account.charges_enabled && account.capabilities?.card_payments === 'active'
    for await (const endpoint of stripe.webhookEndpoints.list({ limit: 100 })) {
      if (acceptsTreeEvents(endpoint)) {
        receiver = true
        break
      }
    }
  }
  catch {
    throw new Error('Stripe account and webhook configuration could not be read. Check the live key and its permissions.')
  }
  if (!ready || !receiver)
    throw new Error('Enable card payments and the Open Farming tree webhook events before deploying. See the operations guide.')
}

async function verifyDeployment(secret: string): Promise<void> {
  const { stripe } = await import('@stacksjs/payments')
  const options = { redirect: 'error', signal: AbortSignal.timeout(20000) } as const
  const result = await fetch(`https://openfarm.ing/api/trees?check=${Date.now()}`, options)
  if (!result.ok || (await result.json() as { billingMode?: string }).billingMode !== 'stripe')
    throw new Error('The deployed API is not offering Stripe checkout.')

  // A signed ping checks the raw body through the public proxy, without any
  // subscription metadata, customer, order, reserved spot or payment.
  const payload = JSON.stringify({ id: 'evt_openfarm_deploy_probe', object: 'event', type: 'ping', livemode: false, data: { object: {} } })
  const signature = await stripe.webhooks.generateTestHeaderStringAsync({ payload, secret })
  const response = await fetch(stripeReceiver, {
    ...options,
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Stripe-Signature': signature },
    body: payload,
  })
  if (!response.ok || (await response.json() as { received?: boolean }).received !== true)
    throw new Error('The production receiver did not accept the signed deployment probe.')
}

if (import.meta.main) {
  const secret = process.env.STRIPE_WEBHOOK_SECRET ?? ''
  if (!hasTreeCredentials(process.env.STRIPE_SECRET_KEY ?? '', secret)) {
    console.log('::warning::Stripe is not configured. New tree purchases remain paused.')
  }
  else if (process.argv[2] === 'before') {
    await verifyMerchant()
  }
  else if (process.argv[2] === 'after') {
    await verifyDeployment(secret)
  }
  else {
    throw new Error('Expected before or after.')
  }
}
