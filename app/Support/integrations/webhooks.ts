import { Buffer } from 'node:buffer'
import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes } from 'node:crypto'
import { lookup as dnsLookup } from 'node:dns/promises'
import { fetchPublicUrl } from '@stacksjs/security'
import { recordHoldingAudit } from '../security/holding-audit'
import { requireAppKeyMaterial } from '../security/key-material'
import { scrubSecretsFromObject } from '../security/secret-scrubber'
import { opsKvGet, opsKvList, opsKvSet, opsKvUpdate } from '../sqlite-kv'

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
  'perimeter.zone_updated',
  'flight.completed',
  'prescription.ready',
  'herd_move.aborted',
  'sensor.offline',
  'lone_worker.overdue',
] as const

const ALLOWED_WEBHOOK_EVENTS = new Set<string>(WEBHOOK_EVENT_TYPES)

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
export const WEBHOOK_RECEIPTS_NS = NS_RECEIPTS
const NS_ROUTING = 'webhooks:routing'

const SECRET_ENC_PREFIX = 'enc:v1:'

function deriveWebhookEncKey(): Buffer {
  return requireAppKeyMaterial('openfarm.ing:webhooks:aes-256-gcm-v1')
}

function encryptWebhookSecret(plaintext: string): string {
  if (!plaintext || plaintext.startsWith(SECRET_ENC_PREFIX))
    return plaintext
  const key = deriveWebhookEncKey()
  try {
    const iv = randomBytes(12)
    const cipher = createCipheriv('aes-256-gcm', key, iv, { authTagLength: 16 })
    const ct = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()])
    const tag = cipher.getAuthTag()
    return `${SECRET_ENC_PREFIX}${iv.toString('hex')}:${tag.toString('hex')}:${ct.toString('hex')}`
  }
  finally {
    key.fill(0)
  }
}

function decryptWebhookSecret(stored: string): string {
  if (!stored || !stored.startsWith(SECRET_ENC_PREFIX))
    return stored
  const key = deriveWebhookEncKey()
  try {
    const parts = stored.slice(SECRET_ENC_PREFIX.length).split(':')
    if (parts.length !== 3)
      throw new Error('Malformed encrypted webhook secret envelope')
    const [ivHex, tagHex, ctHex] = parts as [string, string, string]
    if (!/^[0-9a-f]{24}$/i.test(ivHex) || !/^[0-9a-f]{32}$/i.test(tagHex) || !/^[0-9a-f]*$/i.test(ctHex))
      throw new Error('Invalid IV or auth tag in encrypted webhook secret')
    const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(ivHex, 'hex'), { authTagLength: 16 })
    decipher.setAuthTag(Buffer.from(tagHex, 'hex'))
    return Buffer.concat([decipher.update(Buffer.from(ctHex, 'hex')), decipher.final()]).toString('utf8')
  }
  finally {
    key.fill(0)
  }
}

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
  const raw = opsKvGet<HoldingWebhookSubscription[]>(NS_SUBS, String(farmId)) ?? []
  return raw.map(sub => ({
    ...sub,
    secret: decryptWebhookSecret(sub.secret),
    previousSecret: sub.previousSecret ? decryptWebhookSecret(sub.previousSecret) : null,
  }))
}

function saveSubs(farmId: number, list: HoldingWebhookSubscription[]): void {
  const encrypted = list.map(sub => ({
    ...sub,
    secret: encryptWebhookSecret(sub.secret),
    previousSecret: sub.previousSecret ? encryptWebhookSecret(sub.previousSecret) : null,
  }))
  opsKvSet(NS_SUBS, String(farmId), encrypted)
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
        return { safe: false, reason: 'Webhook hostname resolved to a blocked private or internal network.' }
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

  const secret = `whsec_${randomBytes(24).toString('hex')}`
  const events = [...new Set(input.events.map(e => e.trim()).filter(e => ALLOWED_WEBHOOK_EVENTS.has(e)))].slice(0, 16)
  const sub: HoldingWebhookSubscription = {
    id: `wh_${randomBytes(6).toString('hex')}`,
    farmId: input.farmId,
    label: input.label.trim().slice(0, 120) || 'Control room webhook',
    url: input.url.trim(),
    secret,
    previousSecret: null,
    previousSecretExpiresAt: null,
    events: events.length > 0 ? events : ['incident.escalated', 'emergency.halt'],
    active: true,
    consecutiveFailures: 0,
    pausedReason: null,
    createdAt: new Date().toISOString(),
    lastDeliveredAt: null,
  }
  const res = opsKvUpdate<HoldingWebhookSubscription[], { ok: true, subscription: HoldingWebhookSubscription, secret: string } | { ok: false, error: string }>(
    NS_SUBS,
    String(input.farmId),
    (current) => {
      const list = Array.isArray(current) ? [...current] : []
      if (list.length >= 12)
        return { value: list, result: { ok: false, error: 'Maximum of 12 outbound webhooks per holding reached.' } }
      list.push(sub)
      return { value: list, result: { ok: true, subscription: sub, secret } }
    },
  )
  if (res.ok) {
    recordHoldingAudit(input.farmId, {
      actor: `holding:${input.farmId}`,
      action: 'webhook.created',
      target: sub.id,
      outcome: 'allow',
      metadata: { label: sub.label, events: sub.events },
    })
  }
  return res
}

export function rotateHoldingWebhookSecret(farmId: number, subscriptionId: string): { ok: true, secret: string } | { ok: false, error: string } {
  const res = opsKvUpdate<HoldingWebhookSubscription[], { ok: true, secret: string } | { ok: false, error: string }>(
    NS_SUBS,
    String(farmId),
    (current) => {
      const list = Array.isArray(current) ? [...current] : []
      const sub = list.find(item => item.id === subscriptionId)
      if (!sub)
        return { value: list, result: { ok: false, error: 'Webhook subscription not found on this holding.' } }
      sub.previousSecret = sub.secret
      sub.previousSecretExpiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString()
      sub.secret = `whsec_${randomBytes(24).toString('hex')}`
      return { value: list, result: { ok: true, secret: sub.secret } }
    },
  )
  if (res.ok) {
    recordHoldingAudit(farmId, {
      actor: `holding:${farmId}`,
      action: 'webhook.secret_rotated',
      target: subscriptionId,
      outcome: 'allow',
    })
  }
  return res
}

export function deleteHoldingWebhook(farmId: number, subscriptionId: string): boolean {
  const deleted = opsKvUpdate<HoldingWebhookSubscription[], boolean>(
    NS_SUBS,
    String(farmId),
    (current) => {
      const list = Array.isArray(current) ? current : []
      const next = list.filter(item => item.id !== subscriptionId)
      return { value: next, result: next.length !== list.length }
    },
  )
  if (deleted) {
    recordHoldingAudit(farmId, {
      actor: `holding:${farmId}`,
      action: 'webhook.deleted',
      target: subscriptionId,
      outcome: 'allow',
    })
  }
  return deleted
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

export async function dispatchHoldingWebhookEvent(
  farmId: number,
  event: string,
  payload: Record<string, unknown>,
  options: { fetchImpl?: typeof fetch, dryRun?: boolean, subscriptionId?: string } = {},
): Promise<WebhookDeliveryReceipt[]> {
  const initialSubs = loadSubs(farmId)
  const subs = initialSubs.filter(
    s => s.active
      && (!options.subscriptionId || s.id === options.subscriptionId)
      && (Boolean(options.subscriptionId) || s.events.includes('*') || s.events.includes(event)),
  )
  const receipts: WebhookDeliveryReceipt[] = []
  const updates = new Map<string, { ok: boolean, deliveredAt: string }>()

  const deliverOne = async (sub: HoldingWebhookSubscription): Promise<WebhookDeliveryReceipt> => {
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
    else if (options.fetchImpl) {
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), 4_000)
      try {
        const res = await options.fetchImpl(sub.url, {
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
        error = redactIpLiterals(err instanceof Error ? err.message : 'Network error')
      }
      finally {
        clearTimeout(timer)
      }
    }
    else {
      // Use @stacksjs/security fetchPublicUrl for DNS-pinned TLS SNI fetch (prevents DNS rebinding TOCTOU).
      try {
        const res = await fetchPublicUrl(sub.url, {
          method: 'POST',
          headers: signed.headers,
          body: signed.body,
        }, { maxRedirects: 0, timeoutMs: 4_000 })
        ok = res.ok
        status = res.status
        if (!res.ok)
          error = `HTTP ${res.status}`
      }
      catch (err) {
        const msg = err instanceof Error ? err.message : 'Webhook delivery blocked'
        error = redactIpLiterals(msg)
      }
    }

    const deliveredAt = new Date().toISOString()
    updates.set(sub.id, { ok, deliveredAt })
    if (!ok) {
      totalWebhookFailures += 1
    }

    const projectedFailures = ok ? 0 : sub.consecutiveFailures + 1
    const willAutoPause = !ok && projectedFailures >= 5
    return {
      id: `dlv_${randomBytes(5).toString('hex')}`,
      subscriptionId: sub.id,
      farmId,
      event,
      ok,
      status,
      attempt: 1,
      nextRetryDelaySeconds: ok || willAutoPause ? null : 30,
      ...(error ? { error } : {}),
      deliveredAt,
    }
  }

  // Bounded parallel fanout (concurrency 4) so multiple slow webhooks never stall requests sequentially for up to 48s.
  const CONCURRENCY = 4
  for (let i = 0; i < subs.length; i += CONCURRENCY) {
    const chunk = subs.slice(i, i + CONCURRENCY)
    const settled = await Promise.allSettled(chunk.map(deliverOne))
    for (const item of settled) {
      if (item.status === 'fulfilled')
        receipts.push(item.value)
    }
  }

  // Atomic SQLite KV updates after async I/O so concurrent rotations/deletions are never clobbered.
  if (updates.size > 0) {
    opsKvUpdate<HoldingWebhookSubscription[], void>(NS_SUBS, String(farmId), (current) => {
      const freshSubs = Array.isArray(current) ? [...current] : []
      for (const sub of freshSubs) {
        const outcome = updates.get(sub.id)
        if (!outcome) continue
        if (outcome.ok) {
          sub.consecutiveFailures = 0
          sub.pausedReason = null
          sub.lastDeliveredAt = outcome.deliveredAt
        }
        else {
          sub.consecutiveFailures += 1
          if (sub.consecutiveFailures >= 5) {
            sub.active = false
            sub.pausedReason = `Auto-paused after ${sub.consecutiveFailures} consecutive failures.`
          }
        }
      }
      return { value: freshSubs, result: undefined }
    })
  }

  if (receipts.length > 0) {
    opsKvUpdate<WebhookDeliveryReceipt[], void>(NS_RECEIPTS, String(farmId), (current) => {
      const freshHistory = Array.isArray(current) ? current : []
      return { value: [...receipts.slice().reverse(), ...freshHistory].slice(0, 50), result: undefined }
    })
  }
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
