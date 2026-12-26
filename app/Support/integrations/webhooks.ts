import { createHash, createHmac, randomBytes } from 'node:crypto'
import { lookup as dnsLookup } from 'node:dns/promises'
import { fetchPublicUrl } from '@stacksjs/security'
import { attemptDelivery, dropDeliveries, enqueueDelivery } from '../notifications/outbox'
import type { AttemptResult, OutboxDelivery } from '../notifications/outbox'
import { recordHoldingAudit } from '../security/holding-audit'
import { requireAppKeyMaterial } from '../security/key-material'
import { isSealed, openSecret, sealSecret } from '../security/sealed-secret'
import { scrubSecretsFromObject } from '../security/secret-scrubber'
import { opsKvGet, opsKvList, opsKvUpdate } from '../sqlite-kv'

/**
 * A holding's outbound webhooks: the registry with its sealed signing
 * secrets, the signature, the guarded delivery, and the delivery ledger.
 * Every delivery goes through the persistent outbox, which retries it.
 */

/**
 * The events a holding's webhook can subscribe to. `fanOutSecurityEvent`
 * accepts these names and no others, so nothing is offered that is never sent
 * and nothing is sent that nobody could subscribe to.
 */
export const WEBHOOK_EVENT_TYPES = [
  'incident.created',
  'incident.updated',
  'incident.escalated',
  'incident.resolved',
  'incident.dismissed',
  'emergency.halt',
  'security.mode_changed',
  'perimeter.zone_updated',
  'flight.completed',
  'herd_move.aborted',
  'herd_move.overdue',
  'herd.animals_missing',
  'sensor.offline',
  'lone_worker.overdue',
] as const

/** What a webhook registered without a choice of events gets: the ones that need a person. */
export const DEFAULT_WEBHOOK_EVENTS: readonly WebhookEventType[] = ['incident.created', 'incident.escalated', 'emergency.halt', 'lone_worker.overdue', 'herd_move.aborted', 'herd_move.overdue', 'herd.animals_missing', 'sensor.offline']

const ALLOWED_WEBHOOK_EVENTS = new Set<string>([...WEBHOOK_EVENT_TYPES, '*'])

export type WebhookEventType = typeof WEBHOOK_EVENT_TYPES[number]

export interface HoldingWebhookSubscription {
  id: string
  farmId: number
  label: string
  url: string
  secret: string
  previousSecret?: string | null
  previousSecretExpiresAt?: string | null
  events: string[]
  active: boolean
  consecutiveFailures: number
  pausedReason: string | null
  /** Who chose the address, or who last resumed it. Webhooks from before this was kept name nobody. */
  createdByUserId?: number | null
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
  /** When the attempt was made. It says nothing about success; `ok` does. */
  deliveredAt: string
}

const NS_SUBS = 'webhooks:subs'
const NS_RECEIPTS = 'webhooks:receipts'
export const WEBHOOK_RECEIPTS_NS = NS_RECEIPTS

const SEAL_PURPOSE = 'openfarm.ing:webhooks:aes-256-gcm-v1'
const encryptWebhookSecret = (plaintext: string) => sealSecret(plaintext, SEAL_PURPOSE)
const decryptWebhookSecret = (stored: string) => openSecret(stored, SEAL_PURPOSE)

function parseIpv4Uint32(ip: string): number | null {
  const parts = ip.split('.')
  if (parts.length !== 4)
    return null
  let out = 0
  for (const p of parts) {
    if (!/^\d+$/.test(p) || (p.length > 1 && p.startsWith('0')))
      return null
    const n = Number(p)
    if (n < 0 || n > 255)
      return null
    out = ((out << 8) | n) >>> 0
  }
  return out
}

function isBlockedIpv4Uint32(n: number): boolean {
  const a = (n >>> 24) & 0xff
  const b = (n >>> 16) & 0xff
  const c = (n >>> 8) & 0xff
  if (a === 0 || a === 10 || a === 127) return true
  if (a === 100 && b >= 64 && b <= 127) return true // CGNAT 100.64.0.0/10
  if (a === 169 && b === 254) return true // Link-local / IMDS
  if (a === 172 && b >= 16 && b <= 31) return true
  if (a === 192 && b === 168) return true
  if (a === 192 && b === 0 && c === 0) return true // IANA IPv4 Special Purpose 192.0.0.0/24
  if (a === 192 && b === 0 && c === 2) return true // RFC 5737 TEST-NET-1
  if (a === 192 && b === 88 && c === 99) return true // 6to4 Relay Anycast 192.88.99.0/24
  if (a === 198 && (b === 18 || b === 19)) return true // Benchmark 198.18.0.0/15
  if (a === 198 && b === 51 && c === 100) return true // RFC 5737 TEST-NET-2
  if (a === 203 && b === 0 && c === 113) return true // RFC 5737 TEST-NET-3
  if (a >= 224) return true // Multicast / reserved
  return false
}

function parseIpv6ToBigInt(raw: string): bigint | null {
  if (!raw.includes(':'))
    return null
  const clean = raw.split('%')[0]!.toLowerCase()
  const halves = clean.split('::')
  if (halves.length > 2)
    return null

  const expand = (seg: string): string[] | null => {
    if (!seg) return []
    const parts = seg.split(':')
    const out: string[] = []
    for (let i = 0; i < parts.length; i++) {
      const p = parts[i]!
      if (p.includes('.')) {
        if (i !== parts.length - 1) return null
        const v4 = parseIpv4Uint32(p)
        if (v4 === null) return null
        out.push(((v4 >>> 16) & 0xffff).toString(16), (v4 & 0xffff).toString(16))
      }
      else {
        out.push(p)
      }
    }
    return out
  }

  const left = expand(halves[0] ?? '')
  const right = halves.length === 2 ? expand(halves[1] ?? '') : []
  if (!left || !right)
    return null
  const missing = halves.length === 2 ? 8 - (left.length + right.length) : 0
  if (missing < 0 || (halves.length === 1 && left.length !== 8))
    return null
  const groups = [...left, ...Array.from({ length: missing }, () => '0'), ...right]
  if (groups.length !== 8)
    return null
  let out = 0n
  for (const g of groups) {
    if (!/^[0-9a-f]{1,4}$/.test(g)) return null
    out = (out << 16n) | BigInt(Number.parseInt(g, 16))
  }
  return out
}

const BLOCKED_HOST_PATTERNS = [
  /^localhost$/i,
  /\.localhost$/i,
  /\.local$/i,
  /\.internal$/i,
  /^metadata\.google\.internal$/i,
]

export function isBlockedSsrfHost(rawHost: string): boolean {
  const host = rawHost.trim().replace(/^\[|\]$/g, '').replace(/\.$/, '').toLowerCase()
  if (!host)
    return true
  // Reject integer / hex / octal single-token OR dotted octal/hex IPv4 obfuscations
  if (/^(?:0x[0-9a-f]+|0[0-7]+|\d+)$/i.test(host))
    return true
  if (host.includes('.') && !host.includes(':')) {
    const segs = host.split('.')
    if (segs.length >= 2 && segs.length <= 4 && segs.every(s => /^(?:0x[0-9a-f]+|0[0-7]+|\d+)$/i.test(s))) {
      const hasObfuscated = segs.length !== 4 || segs.some(s => /^0x/i.test(s) || (s.length > 1 && s.startsWith('0')))
      if (hasObfuscated)
        return true
    }
  }
  const v4 = parseIpv4Uint32(host)
  if (v4 !== null)
    return isBlockedIpv4Uint32(v4)
  if (host.includes(':')) {
    const v6 = parseIpv6ToBigInt(host)
    if (v6 === null)
      return true
    if (v6 === 0n || v6 === 1n) // :: or ::1
      return true
    // IPv4-compatible ::a.b.c.d (::/96)
    if ((v6 >> 32n) === 0n) {
      return isBlockedIpv4Uint32(Number(v6 & 0xffffffffn))
    }
    // IPv4-mapped ::ffff:0:0/96 or IPv4-translated ::ffff:0:0:0/96 or NAT64 64:ff9b::/96
    if (
      (v6 >> 32n) === 0xffffn
      || (v6 >> 32n) === 0xffff0000n
      || (v6 >> 32n) === 0x0064ff9b0000000000000000n
    ) {
      const embeddedV4 = Number(v6 & 0xffffffffn)
      if (isBlockedIpv4Uint32(embeddedV4))
        return true
    }
    // Local-use NAT64 64:ff9b:1::/48
    if ((v6 >> 80n) === 0x0064ff9b0001n)
      return true
    // Discard 100::/64
    if ((v6 >> 64n) === 0x0100000000000000n)
      return true
    // Teredo 2001::/32 & Documentation 2001:db8::/32
    if ((v6 >> 96n) === 0x20010000n || (v6 >> 96n) === 0x20010db8n)
      return true
    const top16 = Number((v6 >> 112n) & 0xffffn)
    const top8 = Number((v6 >> 120n) & 0xffn)
    if (top16 === 0x2002) // 6to4 2002::/16
      return true
    if (top8 === 0xfc || top8 === 0xfd || top8 === 0xff) // ULA fc00::/7 & multicast ff00::/8
      return true
    if ((top16 & 0xffc0) === 0xfe80 || (top16 & 0xffc0) === 0xfec0) // Link-local fe80::/10 & deprecated site-local fec0::/10
      return true
    return false
  }
  return BLOCKED_HOST_PATTERNS.some(re => re.test(host))
}

let totalWebhookFailures = 0

function loadSubs(farmId: number): HoldingWebhookSubscription[] {
  return opsKvGet<HoldingWebhookSubscription[]>(NS_SUBS, String(farmId)) ?? []
}

/**
 * Change a holding's webhooks in one transaction. Secrets are sealed on the
 * way in, whatever the change, so no write can leave one readable; a sealed
 * one is stored as it is.
 */
function updateSubs<R>(farmId: number, change: (subs: HoldingWebhookSubscription[]) => R): R {
  return opsKvUpdate<HoldingWebhookSubscription[], R>(NS_SUBS, String(farmId), (current) => {
    const subs = Array.isArray(current) ? [...current] : []
    const result = change(subs)
    return {
      value: subs.map(sub => ({
        ...sub,
        secret: encryptWebhookSecret(sub.secret),
        previousSecret: sub.previousSecret ? encryptWebhookSecret(sub.previousSecret) : null,
      })),
      result,
    }
  })
}

const isReadable = (secret: string | null | undefined): boolean => Boolean(secret) && !isSealed(secret!)

/** Seal the signing secrets stored before they were encrypted. Answers how many holdings had one; none after the first run. */
export function encryptStoredWebhookSecrets(): number {
  const holdings = opsKvList<HoldingWebhookSubscription[]>(NS_SUBS)
    .filter(row => Array.isArray(row.value) && row.value.some(sub => isReadable(sub.secret) || isReadable(sub.previousSecret)))
  for (const row of holdings)
    updateSubs(Number(row.key), () => {})
  return holdings.length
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

const DNS_TIMEOUT_MS = 5000

/** A name server that does not answer must not hold up the person or the delivery waiting for it. */
async function withinDnsTimeout<T>(lookup: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('DNS lookup timed out.')), DNS_TIMEOUT_MS)
  })
  try {
    return await Promise.race([lookup, late])
  }
  finally {
    clearTimeout(timer)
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
      : (await withinDnsTimeout(dnsLookup(host, { all: true }))).map(r => r.address)
    if (ips.length === 0)
      return { safe: false, reason: 'Webhook hostname resolved to no IP addresses.' }
    for (const ip of ips) {
      if (isBlockedSsrfHost(ip))
        return { safe: false, reason: 'Webhook hostname resolved to a blocked private or internal network.' }
    }
    return { safe: true, resolvedIps: ips }
  }
  catch {
    return { safe: false, reason: 'Webhook DNS resolution failed.' }
  }
}

/** The start of a signing secret, or null when the app key it was sealed with has changed. */
function secretPreview(sealed: string): string | null {
  try {
    return `${decryptWebhookSecret(sealed).slice(0, 8)}...`
  }
  catch {
    return null
  }
}

export function listWebhooksForFarm(farmId: number): Array<Omit<HoldingWebhookSubscription, 'secret' | 'previousSecret'> & { secretPreview: string | null }> {
  return loadSubs(farmId).map(sub => ({
    id: sub.id,
    farmId: sub.farmId,
    label: sub.label,
    url: sub.url,
    events: sub.events,
    active: sub.active,
    consecutiveFailures: sub.consecutiveFailures,
    pausedReason: sub.pausedReason,
    createdByUserId: sub.createdByUserId ?? null,
    createdAt: sub.createdAt,
    lastDeliveredAt: sub.lastDeliveredAt,
    secretPreview: secretPreview(sub.secret),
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
  actor?: string
  userId?: number
}): { ok: true, subscription: HoldingWebhookSubscription, secret: string } | { ok: false, error: string } {
  const check = validateOutboundWebhookUrl(input.url)
  if (!check.safe)
    return { ok: false, error: check.reason || 'Invalid webhook URL.' }

  const secret = `whsec_${randomBytes(24).toString('hex')}`
  const events = [...new Set(input.events.map(e => e.trim()).filter(Boolean))]
  const unknown = events.filter(event => !ALLOWED_WEBHOOK_EVENTS.has(event))
  if (unknown.length > 0)
    return { ok: false, error: `Unknown webhook event: ${unknown.join(', ').slice(0, 200)}.` }
  const sub: HoldingWebhookSubscription = {
    id: `wh_${randomBytes(6).toString('hex')}`,
    farmId: input.farmId,
    label: input.label.trim().slice(0, 120) || 'Control room webhook',
    url: input.url.trim(),
    secret,
    previousSecret: null,
    previousSecretExpiresAt: null,
    events: events.length > 0 ? events : [...DEFAULT_WEBHOOK_EVENTS],
    active: true,
    consecutiveFailures: 0,
    pausedReason: null,
    createdByUserId: input.userId ?? null,
    createdAt: new Date().toISOString(),
    lastDeliveredAt: null,
  }
  const res = updateSubs(input.farmId, (subs): { ok: true, subscription: HoldingWebhookSubscription, secret: string } | { ok: false, error: string } => {
    if (subs.length >= 12)
      return { ok: false, error: 'Maximum of 12 outbound webhooks per holding reached.' }
    subs.push(sub)
    return { ok: true, subscription: sub, secret }
  })
  if (res.ok) {
    recordHoldingAudit(input.farmId, {
      actor: input.actor ?? `holding:${input.farmId}`,
      action: 'webhook.created',
      target: sub.id,
      outcome: 'allow',
      metadata: { label: sub.label, events: sub.events },
    })
  }
  return res
}

export function rotateHoldingWebhookSecret(farmId: number, subscriptionId: string, actor = `holding:${farmId}`): { ok: true, secret: string } | { ok: false, error: string } {
  const res = updateSubs(farmId, (subs): { ok: true, secret: string } | { ok: false, error: string } => {
    const sub = subs.find(item => item.id === subscriptionId)
    if (!sub)
      return { ok: false, error: 'Webhook subscription not found on this holding.' }
    const secret = `whsec_${randomBytes(24).toString('hex')}`
    sub.previousSecret = sub.secret
    sub.previousSecretExpiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString()
    sub.secret = secret
    return { ok: true, secret }
  })
  if (res.ok)
    recordHoldingAudit(farmId, { actor, action: 'webhook.secret_rotated', target: subscriptionId, outcome: 'allow' })
  return res
}

export function deleteHoldingWebhook(farmId: number, subscriptionId: string, actor = `holding:${farmId}`): boolean {
  const deleted = updateSubs(farmId, (subs) => {
    const at = subs.findIndex(item => item.id === subscriptionId)
    if (at < 0)
      return false
    subs.splice(at, 1)
    return true
  })
  if (deleted)
    recordHoldingAudit(farmId, { actor, action: 'webhook.deleted', target: subscriptionId, outcome: 'allow' })
  return deleted
}

/** Send events to a paused webhook again. False when the holding has no such webhook. */
export function resumeHoldingWebhook(farmId: number, subscriptionId: string, actor = `holding:${farmId}`, userId?: number): boolean {
  const resumed = updateSubs(farmId, (subs) => {
    const sub = subs.find(item => item.id === subscriptionId)
    if (!sub)
      return false
    markHealthy(sub)
    // Whoever resumes it answers for the address from here on.
    if (userId)
      sub.createdByUserId = userId
    return true
  })
  if (resumed)
    recordHoldingAudit(farmId, { actor, action: 'webhook.resumed', target: subscriptionId, outcome: 'allow' })
  return resumed
}

/** The `pausedReason` of a webhook whose creator may no longer manage webhooks on the holding. */
export const PAUSED_CREATOR_LEFT = 'creator_left'

/** The webhooks that stopped by themselves, for each holding that has any webhook. */
export function pausedWebhooks(): Map<number, Array<{ id: string, label: string, creatorLeft: boolean }>> {
  return new Map(opsKvList<HoldingWebhookSubscription[]>(NS_SUBS)
    .filter(row => Array.isArray(row.value) && row.value.length > 0)
    .map(row => [Number(row.key), row.value.filter(sub => !sub.active).map(sub => ({ id: sub.id, label: sub.label, creatorLeft: sub.pausedReason === PAUSED_CREATOR_LEFT }))]))
}

/** Pause every active webhook this person set up, and drop what was still on its way to them. Answers how many. */
export function pauseWebhooksOf(farmId: number, userId: number): number {
  const paused = updateSubs(farmId, (subs) => {
    const theirs = subs.filter(sub => sub.active && sub.createdByUserId === userId)
    for (const sub of theirs) {
      sub.active = false
      sub.pausedReason = PAUSED_CREATOR_LEFT
    }
    return theirs.map(sub => sub.id)
  })
  if (paused.length > 0)
    dropDeliveries(farmId, delivery => delivery.channel === 'webhook' && paused.includes(delivery.target))
  for (const id of paused)
    recordHoldingAudit(farmId, { actor: 'system', action: 'webhook.paused', target: id, outcome: 'warn', metadata: { reason: PAUSED_CREATOR_LEFT } })
  return paused.length
}

function markHealthy(sub: HoldingWebhookSubscription): void {
  sub.active = true
  sub.consecutiveFailures = 0
  sub.pausedReason = null
}

export function buildSignedHoldingWebhook(
  sub: Pick<HoldingWebhookSubscription, 'url' | 'secret' | 'previousSecret' | 'previousSecretExpiresAt'>,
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
  const prevGraceOk = !sub.previousSecretExpiresAt || Date.parse(sub.previousSecretExpiresAt) > now.getTime()
  if (sub.previousSecret && prevGraceOk) {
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
  const sigInputParts = [`sig1=${sigParams}`]
  const sigHeaderParts = [`sig1=:${rfc9421Mac}:`]
  if (sub.previousSecret && prevGraceOk) {
    const prevParams = `("@method" "@path" "content-digest");created=${timestamp};expires=${expires};keyid="openfarming-v1-prev";alg="hmac-sha256"`
    const prevBase = [
      '"@method": POST',
      `"@path": ${parsedUrl.pathname || '/'}`,
      `"content-digest": ${contentDigest}`,
      `"@signature-params": ${prevParams}`,
    ].join('\n')
    const prevMac = createHmac('sha256', sub.previousSecret).update(prevBase, 'utf8').digest('base64')
    sigInputParts.push(`sig1_prev=${prevParams}`)
    sigHeaderParts.push(`sig1_prev=:${prevMac}:`)
  }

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
      'Signature-Input': sigInputParts.join(', '),
      'Signature': sigHeaderParts.join(', '),
    },
  }
}

function redactIpLiterals(msg: string): string {
  return msg
    .replace(/\b(?:\d{1,3}\.){3}\d{1,3}\b/g, '[redacted-ip]')
    .replace(/\[?(?:[0-9a-fA-F]{1,4}:){2,7}[0-9a-fA-F]{0,4}\]?|::1\b|::ffff:[0-9a-fA-F:.]+/gi, '[redacted-ip]')
}

interface PostResult { ok: boolean, status: number, error?: string }

/** POST a signed body to a public HTTPS address. Only a 2xx answer counts as accepted. */
async function postSigned(url: string, signed: ReturnType<typeof buildSignedHoldingWebhook>, fetchImpl?: typeof fetch): Promise<PostResult> {
  if (!signed.safe)
    return { ok: false, status: 0, error: signed.reason }
  const request = { method: 'POST', headers: signed.headers, body: signed.body }
  try {
    // fetchPublicUrl pins the resolved address for the TLS connection, so a
    // name that changes its address between check and call cannot reach inside.
    const res = fetchImpl
      ? await fetchImpl(url, { ...request, redirect: 'error', signal: AbortSignal.timeout(4_000) })
      : await fetchPublicUrl(url, request, { maxRedirects: 0, timeoutMs: 4_000 })
    return { ok: res.ok, status: res.status, ...(res.ok ? {} : { error: `HTTP ${res.status}` }) }
  }
  catch (error) {
    return { ok: false, status: 0, error: redactIpLiterals(error instanceof Error ? error.message : 'Network error') }
  }
}

/** Sign for one webhook and post. The delivery id stays the same on every retry, so a receiver can drop a copy. */
async function postToSubscription(sub: HoldingWebhookSubscription, event: string, payload: unknown, deliveryId: string, options: { fetchImpl?: typeof fetch, now?: Date }): Promise<PostResult> {
  let opened: HoldingWebhookSubscription
  try {
    opened = { ...sub, secret: decryptWebhookSecret(sub.secret), previousSecret: sub.previousSecret ? decryptWebhookSecret(sub.previousSecret) : null }
  }
  catch {
    return { ok: false, status: 0, error: 'The signing secret cannot be read. Rotate it.' }
  }
  return await postSigned(sub.url, withDeliveryId(buildSignedHoldingWebhook(opened, event, payload, options.now), deliveryId), options.fetchImpl)
}

function withDeliveryId(signed: ReturnType<typeof buildSignedHoldingWebhook>, deliveryId: string): ReturnType<typeof buildSignedHoldingWebhook> {
  return { ...signed, headers: { ...signed.headers, 'X-OpenFarming-Delivery': createHash('sha256').update(deliveryId, 'utf8').digest('hex').slice(0, 32) } }
}

/** The key a holding's control room verifies our signature with. It follows from the app key, so it is not stored. */
export function controlRoomSigningSecret(farmId: number): string {
  return `whsec_${requireAppKeyMaterial(`openfarm.ing:control-room-webhook:farm:${farmId}`).subarray(0, 24).toString('hex')}`
}

function recordReceipt(farmId: number, receipt: Omit<WebhookDeliveryReceipt, 'id' | 'farmId'>): WebhookDeliveryReceipt {
  const full: WebhookDeliveryReceipt = { id: `dlv_${randomBytes(5).toString('hex')}`, farmId, ...receipt }
  opsKvUpdate<WebhookDeliveryReceipt[], void>(NS_RECEIPTS, String(farmId), current => ({
    value: [full, ...(Array.isArray(current) ? current : [])].slice(0, 50),
    result: undefined,
  }))
  return full
}

const PAUSE_AFTER_FAILED_DELIVERIES = 5

/**
 * What an attempt says about the webhook. A delivery counts against it once,
 * on its first failed attempt, so the retries of one event through a short
 * outage do not pause it. Anything it accepts makes it healthy again, except
 * one whose creator left: only somebody who may manage webhooks resumes that.
 */
function recordHealth(farmId: number, subscriptionId: string, ok: boolean, firstAttempt: boolean, now: Date, concealed = false): void {
  updateSubs(farmId, (subs) => {
    const sub = subs.find(item => item.id === subscriptionId)
    if (!sub)
      return
    if (ok) {
      if (sub.pausedReason !== PAUSED_CREATOR_LEFT)
        markHealthy(sub)
      // The console shows this time, and a coercion alarm must not show there.
      if (!concealed)
        sub.lastDeliveredAt = now.toISOString()
    }
    else if (firstAttempt) {
      sub.consecutiveFailures += 1
      if (sub.active && sub.consecutiveFailures >= PAUSE_AFTER_FAILED_DELIVERIES) {
        sub.active = false
        sub.pausedReason = `Paused after ${sub.consecutiveFailures} deliveries in a row failed.`
      }
    }
  })
}

/** Active webhooks of a holding that subscribe to an event. */
export function subscribedWebhooks(farmId: number, event: WebhookEventType): HoldingWebhookSubscription[] {
  return loadSubs(farmId).filter(sub => sub.active && (sub.events.includes('*') || sub.events.includes(event)))
}

/** Put an event in the outbox for every active webhook that subscribes to it. Answers how many are new. */
export function queueWebhookEvent(
  farmId: number,
  event: WebhookEventType,
  payload: Record<string, unknown>,
  options: { eventKey: string, concealed?: boolean, now?: Date },
): number {
  const scrubbed = scrubSecretsFromObject(payload)
  return subscribedWebhooks(farmId, event).filter(sub => enqueueDelivery({
    farmId,
    id: `${options.eventKey}:${sub.id}`,
    channel: 'webhook',
    target: sub.id,
    event,
    payload: scrubbed,
    ...(options.concealed ? { concealed: true } : {}),
  }, { now: options.now })).length
}

/**
 * Attempt one waiting webhook or control-room delivery, and enter the attempt
 * in the ledger. `controlRoomUrl` reads the address the holding has saved now.
 */
export async function attemptWebhookDelivery(
  waiting: Pick<OutboxDelivery, 'farmId' | 'id'>,
  controlRoomUrl: (farmId: number) => Promise<string>,
  options: { fetchImpl?: typeof fetch, now?: Date } = {},
): Promise<WebhookDeliveryReceipt | null> {
  const now = options.now ?? new Date()
  let status = 0
  const attempt = await attemptDelivery(waiting.farmId, waiting.id, async (delivery): Promise<AttemptResult> => {
    let posted: PostResult
    if (delivery.channel === 'control_room') {
      const url = await controlRoomUrl(delivery.farmId)
      if (!url)
        return { accepted: false, final: true, error: 'No control room is configured.' }
      posted = await postSigned(url, withDeliveryId(buildSignedHoldingWebhook({ url, secret: controlRoomSigningSecret(delivery.farmId) }, delivery.event, delivery.payload, now), delivery.id), options.fetchImpl)
    }
    else {
      const sub = loadSubs(delivery.farmId).find(item => item.id === delivery.target)
      if (!sub)
        return { accepted: false, final: true, error: 'The webhook was deleted.' }
      if (sub.pausedReason === PAUSED_CREATOR_LEFT)
        return { accepted: false, final: true, error: 'Whoever set this webhook up may no longer manage webhooks.' }
      posted = await postToSubscription(sub, delivery.event, delivery.payload, delivery.id, { fetchImpl: options.fetchImpl, now })
    }
    status = posted.status
    return { accepted: posted.ok, error: posted.error }
  }, options.now)
  if (!attempt)
    return null

  const { delivery, result } = attempt
  // Nothing was posted: there was no address left to post to.
  if (result.final)
    return null
  if (!result.accepted)
    totalWebhookFailures += 1
  if (delivery.channel === 'webhook')
    recordHealth(delivery.farmId, delivery.target, result.accepted, delivery.attempts === 0, now, delivery.concealed)
  const receipt = {
    subscriptionId: delivery.target,
    event: delivery.event,
    ok: result.accepted,
    status,
    attempt: delivery.attempts + 1,
    nextRetryDelaySeconds: attempt.nextRetrySeconds,
    ...(result.error ? { error: result.error } : {}),
    deliveredAt: now.toISOString(),
  }
  // The ledger is on the console and in the export, where a coercion alarm must not show.
  return delivery.concealed ? { id: '', farmId: delivery.farmId, ...receipt } : recordReceipt(delivery.farmId, receipt)
}

export type WebhookTestResult
  = | { ok: false, sent: false, status: 404, error: string }
    /** A dry run: the request was built and signed, and nothing was sent or recorded. */
    | { ok: boolean, sent: false, error?: string }
    | { ok: boolean, sent: true, receipt: WebhookDeliveryReceipt }

const TEST_EVENT: WebhookEventType = 'incident.escalated'

/**
 * Try a webhook. A live test posts a marked event, paused or not, and one the
 * receiver accepts sets a webhook that was paused for failing working again. A
 * dry run sends nothing and so changes nothing.
 */
export async function testHoldingWebhook(
  farmId: number,
  subscriptionId: string,
  options: { live: boolean, fetchImpl?: typeof fetch, now?: Date },
): Promise<WebhookTestResult> {
  const sub = loadSubs(farmId).find(item => item.id === subscriptionId)
  if (!sub)
    return { ok: false, sent: false, status: 404, error: 'Webhook subscription not found on this holding.' }
  if (!options.live) {
    const check = await validateOutboundWebhookDns(sub.url)
    return { ok: check.safe, sent: false, ...(check.reason ? { error: check.reason } : {}) }
  }

  const now = options.now ?? new Date()
  const posted = await postToSubscription(sub, TEST_EVENT, { test: true, farmId, message: 'Signed Open Farming webhook verification ping.' }, `test:${randomBytes(8).toString('hex')}`, { fetchImpl: options.fetchImpl, now })
  if (posted.ok)
    recordHealth(farmId, sub.id, true, false, now)
  else
    totalWebhookFailures += 1
  const receipt = recordReceipt(farmId, {
    subscriptionId: sub.id,
    event: TEST_EVENT,
    ok: posted.ok,
    status: posted.status,
    attempt: 1,
    nextRetryDelaySeconds: null,
    ...(posted.error ? { error: posted.error } : {}),
    deliveredAt: now.toISOString(),
  })
  return { ok: posted.ok, sent: true, receipt }
}
