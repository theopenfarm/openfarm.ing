import { createHash, createHmac, randomBytes } from 'node:crypto'
import { lookup as dnsLookup } from 'node:dns/promises'
import { scrubSecretsFromObject } from '../security/secret-scrubber'
import { opsKvGet, opsKvList, opsKvSet } from '../sqlite-kv'

/**
 * SQLite-persisted Holding-Scoped Outbound Webhook Registry, Delivery Ledger,
 * Dual-Secret Rotation, Runtime Secret Scrubber, Circuit-Breaker Auto-Pause,
 * and Quiet-Hours Alert Routing.
 */

export const WEBHOOK_EVENT_TYPES = [
  'incident.created',
  'incident.escalated',
  'emergency.halt',
  'security.mode_changed',
  'flight.completed',
  'prescription.ready',
  'herd_move.aborted',
  'sensor.offline',
] as const

export type WebhookEventType = typeof WEBHOOK_EVENT_TYPES[number]

export interface HoldingWebhookSubscription {
  id: string
  farmId: number
  label: string
  url: string
  secret: string
  previousSecret?: string | null
  events: string[]
  active: boolean
  consecutiveFailures: number
  pausedReason: string | null
  createdAt: string
  lastDeliveredAt: string | null
}

export interface WebhookDeliveryReceipt {
  id: string
  subscriptionId: string
  farmId: number
  event: string
  ok: boolean
  status: number
  attempt: number
  nextRetryDelaySeconds: number | null
  error?: string
  deliveredAt: string
}

export interface AlertRoutingRule {
  farmId: number
  quietHoursStart: string
  quietHoursEnd: string
  tier1Channel: 'digest' | 'push' | 'webhook'
  tier2Channel: 'push_sms' | 'webhook'
  tier3BypassQuietHours: boolean
  deputyPhoneOrEmail: string
  escalateAfterMinutes: number
}

const NS_SUBS = 'webhooks:subs'
const NS_RECEIPTS = 'webhooks:receipts'
const NS_ROUTING = 'webhooks:routing'

const BLOCKED_HOST_PATTERNS = [
  /^localhost$/i,
  /\.localhost$/i,
  /^127\./,
  /^10\./,
  /^192\.168\./,
  /^169\.254\./,
  /^172\.(?:1[6-9]|2\d|3[01])\./,
  /^100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./,
  /^0\./,
  /^(?:22[4-9]|23\d|24\d|25[0-5])\./,
  /^::1$/,
  /^::$/,
  /^::ffff:/i,
  /^fc/i,
  /^fd/i,
  /^fe80/i,
  /^ff/i,
  /\.local$/i,
  /\.internal$/i,
  /^metadata\.google\.internal$/i,
]

export function isBlockedSsrfHost(rawHost: string): boolean {
  const host = rawHost.trim().replace(/^\[|\]$/g, '').replace(/\.$/, '').toLowerCase()
  if (!host)
    return true
  // Reject integer / hex / octal single-token IPv4 obfuscations (e.g. 2130706433, 0x7f000001)
  if (/^(?:0x[0-9a-f]+|0[0-7]+|\d+)$/i.test(host))
    return true
  return BLOCKED_HOST_PATTERNS.some(re => re.test(host))
}

let totalWebhookFailures = 0

function loadSubs(farmId: number): HoldingWebhookSubscription[] {
  return opsKvGet<HoldingWebhookSubscription[]>(NS_SUBS, String(farmId)) ?? []
}

function saveSubs(farmId: number, list: HoldingWebhookSubscription[]): void {
  opsKvSet(NS_SUBS, String(farmId), list)
}

export function validateOutboundWebhookUrl(rawUrl: string): { safe: boolean, reason?: string } {
  try {
    const parsed = new URL(rawUrl.trim())
    if (parsed.protocol !== 'https:')
      return { safe: false, reason: 'Webhook destination must use HTTPS.' }
    if (parsed.username || parsed.password)
      return { safe: false, reason: 'Webhook URL must not embed credentials.' }
    if (parsed.port && parsed.port !== '443')
      return { safe: false, reason: 'Webhook destination must use standard HTTPS port 443.' }
    const host = parsed.hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '').toLowerCase()
    if (isBlockedSsrfHost(host))
      return { safe: false, reason: 'Webhook destination blocked by SSRF private-network policy.' }
    return { safe: true }
  }
  catch {
    return { safe: false, reason: 'Malformed webhook URL.' }
  }
}

export async function validateOutboundWebhookDns(
  rawUrl: string,
  resolveHost?: (host: string) => Promise<string[]>,
): Promise<{ safe: boolean, resolvedIps?: string[], reason?: string }> {
  const staticCheck = validateOutboundWebhookUrl(rawUrl)
  if (!staticCheck.safe)
    return staticCheck

  const parsed = new URL(rawUrl.trim())
  const host = parsed.hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '').toLowerCase()
  try {
    const ips = resolveHost
      ? await resolveHost(host)
      : (await dnsLookup(host, { all: true })).map(r => r.address)
    if (ips.length === 0)
      return { safe: false, reason: 'Webhook hostname resolved to no IP addresses.' }
    for (const ip of ips) {
      if (isBlockedSsrfHost(ip))
        return { safe: false, resolvedIps: ips, reason: `Webhook hostname resolved to blocked SSRF IP (${ip}).` }
    }
    return { safe: true, resolvedIps: ips }
  }
  catch {
    return { safe: false, reason: 'Webhook DNS resolution failed.' }
  }
}

export function listWebhooksForFarm(farmId: number): Array<Omit<HoldingWebhookSubscription, 'secret' | 'previousSecret'> & { secretPreview: string }> {
  return loadSubs(farmId).map(sub => ({
    id: sub.id,
    farmId: sub.farmId,
    label: sub.label,
    url: sub.url,
    events: sub.events,
    active: sub.active,
    consecutiveFailures: sub.consecutiveFailures,
    pausedReason: sub.pausedReason,
    createdAt: sub.createdAt,
    lastDeliveredAt: sub.lastDeliveredAt,
    secretPreview: `${sub.secret.slice(0, 8)}...`,
  }))
}

export function activeWebhookCount(): number {
  let count = 0
  for (const row of opsKvList<HoldingWebhookSubscription[]>(NS_SUBS))
    count += row.value.filter(s => s.active).length
  return count
}

export function listWebhookReceiptsForFarm(farmId: number): WebhookDeliveryReceipt[] {
  return opsKvGet<WebhookDeliveryReceipt[]>(NS_RECEIPTS, String(farmId)) ?? []
}

export function webhookFailureCounter(): number {
  return totalWebhookFailures
}

export function registerHoldingWebhook(input: {
  farmId: number
  label: string
  url: string
  events: readonly string[]
}): { ok: true, subscription: HoldingWebhookSubscription, secret: string } | { ok: false, error: string } {
  const check = validateOutboundWebhookUrl(input.url)
  if (!check.safe)
    return { ok: false, error: check.reason || 'Invalid webhook URL.' }

  const list = loadSubs(input.farmId)
  if (list.length >= 12)
    return { ok: false, error: 'Maximum of 12 outbound webhooks per holding reached.' }

  const secret = `whsec_${randomBytes(24).toString('hex')}`
  const events = [...new Set(input.events.map(e => e.trim()).filter(Boolean))]
  const sub: HoldingWebhookSubscription = {
    id: `wh_${randomBytes(6).toString('hex')}`,
    farmId: input.farmId,
    label: input.label.trim().slice(0, 120) || 'Control room webhook',
    url: input.url.trim(),
    secret,
    previousSecret: null,
    events: events.length > 0 ? events : ['incident.escalated', 'emergency.halt'],
    active: true,
    consecutiveFailures: 0,
    pausedReason: null,
    createdAt: new Date().toISOString(),
    lastDeliveredAt: null,
  }
  list.push(sub)
  saveSubs(input.farmId, list)
  return { ok: true, subscription: sub, secret }
}

export function rotateHoldingWebhookSecret(farmId: number, subscriptionId: string): { ok: true, secret: string } | { ok: false, error: string } {
  const list = loadSubs(farmId)
  const sub = list.find(item => item.id === subscriptionId)
  if (!sub)
    return { ok: false, error: 'Webhook subscription not found on this holding.' }
  sub.previousSecret = sub.secret
  sub.secret = `whsec_${randomBytes(24).toString('hex')}`
  saveSubs(farmId, list)
  return { ok: true, secret: sub.secret }
}

export function deleteHoldingWebhook(farmId: number, subscriptionId: string): boolean {
  const list = loadSubs(farmId)
  const next = list.filter(item => item.id !== subscriptionId)
  if (next.length === list.length)
    return false
  saveSubs(farmId, next)
  return true
}

export function buildSignedHoldingWebhook(
  sub: Pick<HoldingWebhookSubscription, 'url' | 'secret' | 'previousSecret'>,
  event: string,
  payload: unknown,
  now = new Date(),
): { safe: boolean, reason?: string, timestamp: number, body: string, headers: Record<string, string> } {
  const timestamp = Math.floor(now.getTime() / 1000)
  const scrubbed = scrubSecretsFromObject(payload)
  const body = JSON.stringify({ event, timestamp, data: scrubbed })
  const check = validateOutboundWebhookUrl(sub.url)
  if (!check.safe)
    return { safe: false, reason: check.reason, timestamp, body, headers: {} }

  const primary = createHmac('sha256', sub.secret).update(`${timestamp}.${body}`, 'utf8').digest('hex')
  const sigs = [`v1=${primary}`]
  if (sub.previousSecret) {
    const prev = createHmac('sha256', sub.previousSecret).update(`${timestamp}.${body}`, 'utf8').digest('hex')
    sigs.push(`v1_prev=${prev}`)
  }

  // RFC 9530 Content-Digest + RFC 9421 HTTP Message Signature over method, path, and body digest
  const parsedUrl = new URL(sub.url.trim())
  const contentDigest = `sha-256=:${createHash('sha256').update(body, 'utf8').digest('base64')}:`
  const expires = timestamp + 300
  const sigParams = `("@method" "@path" "content-digest");created=${timestamp};expires=${expires};keyid="openfarming-v1";alg="hmac-sha256"`
  const signatureBase = [
    '"@method": POST',
    `"@path": ${parsedUrl.pathname || '/'}`,
    `"content-digest": ${contentDigest}`,
    `"@signature-params": ${sigParams}`,
  ].join('\n')
  const rfc9421Mac = createHmac('sha256', sub.secret).update(signatureBase, 'utf8').digest('base64')

  return {
    safe: true,
    timestamp,
    body,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'X-OpenFarming-Event': event,
      'X-OpenFarming-Timestamp': String(timestamp),
      'X-OpenFarming-Signature': sigs.join(','),
      'Content-Digest': contentDigest,
      'Signature-Input': `sig1=${sigParams}`,
      'Signature': `sig1=:${rfc9421Mac}:`,
    },
  }
}

export async function dispatchHoldingWebhookEvent(
  farmId: number,
  event: string,
  payload: Record<string, unknown>,
  options: { fetchImpl?: typeof fetch, dryRun?: boolean, subscriptionId?: string } = {},
): Promise<WebhookDeliveryReceipt[]> {
  const allSubs = loadSubs(farmId)
  const subs = allSubs.filter(
    s => s.active
      && (!options.subscriptionId || s.id === options.subscriptionId)
      && (s.events.includes('*') || s.events.includes(event)),
  )
  const receipts: WebhookDeliveryReceipt[] = []
  const history = listWebhookReceiptsForFarm(farmId)

  for (const sub of subs) {
    const signed = buildSignedHoldingWebhook(sub, event, payload)
    let ok = false
    let status = 0
    let error: string | undefined

    if (!signed.safe) {
      error = signed.reason
    }
    else if (options.dryRun) {
      ok = true
      status = 200
    }
    else {
      const dnsCheck = options.fetchImpl ? { safe: true } : await validateOutboundWebhookDns(sub.url)
      if (!dnsCheck.safe) {
        error = dnsCheck.reason ?? 'Webhook DNS resolution blocked by SSRF policy.'
      }
      else {
        const controller = new AbortController()
        const timer = setTimeout(() => controller.abort(), 4_000)
        try {
          const fetcher = options.fetchImpl ?? fetch
          const res = await fetcher(sub.url, {
            method: 'POST',
            headers: signed.headers,
            body: signed.body,
            redirect: 'error',
            signal: controller.signal,
          })
          ok = res.ok
          status = res.status
          if (!res.ok)
            error = `HTTP ${res.status}`
        }
        catch (err) {
          error = err instanceof Error ? err.message : 'Network error'
        }
        finally {
          clearTimeout(timer)
        }
      }
    }

    if (ok) {
      sub.consecutiveFailures = 0
      sub.pausedReason = null
      sub.lastDeliveredAt = new Date().toISOString()
    }
    else {
      totalWebhookFailures += 1
      sub.consecutiveFailures += 1
      if (sub.consecutiveFailures >= 5) {
        sub.active = false
        sub.pausedReason = `Auto-paused after ${sub.consecutiveFailures} consecutive failures.`
      }
    }

    const receipt: WebhookDeliveryReceipt = {
      id: `dlv_${randomBytes(5).toString('hex')}`,
      subscriptionId: sub.id,
      farmId,
      event,
      ok,
      status,
      attempt: 1,
      nextRetryDelaySeconds: ok || !sub.active ? null : 30,
      ...(error ? { error } : {}),
      deliveredAt: new Date().toISOString(),
    }
    receipts.push(receipt)
    history.unshift(receipt)
  }

  saveSubs(farmId, allSubs)
  opsKvSet(NS_RECEIPTS, String(farmId), history.slice(0, 50))
  return receipts
}

export function getAlertRoutingRule(farmId: number): AlertRoutingRule {
  return opsKvGet<AlertRoutingRule>(NS_ROUTING, String(farmId)) ?? {
    farmId,
    quietHoursStart: '22:00',
    quietHoursEnd: '06:00',
    tier1Channel: 'digest',
    tier2Channel: 'push_sms',
    tier3BypassQuietHours: true,
    deputyPhoneOrEmail: '',
    escalateAfterMinutes: 5,
  }
}

export function saveAlertRoutingRule(rule: AlertRoutingRule): AlertRoutingRule {
  const clean: AlertRoutingRule = {
    ...rule,
    escalateAfterMinutes: Math.max(1, Math.min(60, Math.round(rule.escalateAfterMinutes || 5))),
    tier3BypassQuietHours: true,
    deputyPhoneOrEmail: rule.deputyPhoneOrEmail.trim().slice(0, 160),
  }
  opsKvSet(NS_ROUTING, String(rule.farmId), clean)
  return clean
}
