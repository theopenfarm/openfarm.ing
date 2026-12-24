import { Action } from '@stacksjs/actions'
import { processTreeStripeWebhook } from '../../Support/trees/billing'

const PRIVATE_JSON = { 'Cache-Control': 'private, no-store' }

/**
 * Signed Stripe webhook receiver powered by `@stacksjs/payments`
 * (`Payment.processWebhook`, event deduplication in `payment_webhook_events`,
 * `checkoutOutcome`, and `syncStripeSubscription`).
 */
export const StripeWebhookAction = new Action({
  name: 'StripeWebhookAction',
  description: 'Verify and process signed Stripe subscription and checkout webhooks',
  method: 'POST',

  async handle(request: RequestInstance) {
    const secret = String(process.env.STRIPE_WEBHOOK_SECRET ?? '').trim()
    if (!secret)
      return Response.json({ ok: false, code: 'missing_config', message: 'Stripe webhook secret is not configured.' }, { status: 503, headers: PRIVATE_JSON })

    const signature = request.headers?.get?.('stripe-signature') ?? ''
    if (!signature)
      return Response.json({ ok: false, code: 'missing_signature', message: 'Missing Stripe-Signature header.' }, { status: 400, headers: PRIVATE_JSON })

    const rawBody = typeof (request as unknown as { text?: () => Promise<string> }).text === 'function'
      ? await (request as unknown as { text: () => Promise<string> }).text()
      : String((request as unknown as { rawBody?: unknown }).rawBody ?? '')

    const result = await processTreeStripeWebhook(rawBody, signature, secret)
    if (!result.success) {
      const status = result.statusCode ?? (result.stage === 'signature' ? 400 : 500)
      return Response.json({ ok: false, error: result.error ?? 'Webhook processing failed.' }, { status, headers: PRIVATE_JSON })
    }

    return Response.json({
      received: true,
      eventType: result.eventType ?? null,
      duplicate: Boolean(result.duplicate),
    }, { headers: PRIVATE_JSON })
  },
})
