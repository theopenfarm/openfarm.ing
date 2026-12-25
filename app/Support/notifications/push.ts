import type { PushDriver, VapidKeys } from '@stacksjs/push'
import { createHash, randomUUID } from 'node:crypto'
import { config } from '@stacksjs/config'
import { log } from '@stacksjs/logging'
import { recordNotificationDelivery } from '@stacksjs/notifications'
import { generateVapidKeys, isDeadPushToken, send as sendNativePush, sendWebPush } from '@stacksjs/push'
import { isSealed, openSecret, sealSecret } from '../security/sealed-secret'
import { opsKvDeleteKeys, opsKvGet, opsKvList, opsKvSet } from '../sqlite-kv'

/**
 * Browser Web Push (RFC 8292 VAPID + AES-128-GCM) and native mobile push
 * (Expo / FCM / APNs) powered by `@stacksjs/push`.
 *
 * Subscriptions are scoped to a signed-in user in SQLite's operational KV store
 * and automatically pruned when a push service returns HTTP 404/410 or flags an
 * unregistered device token.
 */

const NS_VAPID = 'notifications:vapid'
const NS_PUSH_SUBS = 'notifications:push_subs'
const VAPID_SEAL_PURPOSE = 'openfarm.ing:vapid:aes-256-gcm-v1'
const MAX_DEVICES_PER_USER = 10

export interface StoredWebPushDevice {
  id: string
  userId: number
  kind: 'web-push'
  endpoint: string
  endpointHash: string
  keys: { p256dh: string, auth: string }
  deviceLabel: string
  createdAt: string
  lastUsedAt: string | null
}

export interface StoredNativePushDevice {
  id: string
  userId: number
  kind: Exclude<PushDriver, 'web-push'>
  token: string
  tokenHash: string
  deviceLabel: string
  createdAt: string
  lastUsedAt: string | null
}

export type StoredPushDevice = StoredWebPushDevice | StoredNativePushDevice

export interface PublicPushDevice {
  id: string
  kind: StoredPushDevice['kind']
  deviceLabel: string
  endpointHost: string
  createdAt: string
  lastUsedAt: string | null
}

export interface PushDispatchPayload {
  title: string
  body: string
  url?: string
  tag?: string
  severity?: 'critical' | 'high' | 'medium' | 'info'
  category?: string
  farmId?: number
  badge?: number
}

export interface PushDeliverySummary {
  attempted: number
  delivered: number
  expiredRemoved: number
  errors: string[]
}

function sha256Short(value: string): string {
  return createHash('sha256').update(value).digest('hex').slice(0, 24)
}

function vapidSubject(): string {
  const configured = String(process.env.VAPID_SUBJECT ?? '').trim()
  if (configured && (configured.startsWith('mailto:') || configured.startsWith('https://')))
    return configured
  const from = String(config.email?.from?.address ?? '').trim()
  return from ? `mailto:${from}` : 'mailto:hello@openfarm.ing'
}

/**
 * Resolves the installation's VAPID keypair: uses `VAPID_PUBLIC_KEY` and
 * `VAPID_PRIVATE_KEY` from env when set, otherwise lazily generates and seals a
 * persistent per-installation keypair so browser push works with zero setup.
 */
export function getOrCreateVapidKeys(): VapidKeys {
  const envPublic = String(process.env.VAPID_PUBLIC_KEY ?? '').trim()
  const envPrivate = String(process.env.VAPID_PRIVATE_KEY ?? '').trim()
  if (envPublic && envPrivate)
    return { publicKey: envPublic, privateKey: envPrivate }

  const stored = opsKvGet<{ publicKey?: string, privateKey?: string }>(NS_VAPID, 'default')
  if (stored?.publicKey && stored?.privateKey) {
    try {
      const privateKey = isSealed(stored.privateKey)
        ? openSecret(stored.privateKey, VAPID_SEAL_PURPOSE)
        : stored.privateKey
      if (privateKey)
        return { publicKey: stored.publicKey, privateKey }
    }
    catch (error) {
      log.warn(`[push] could not unseal stored VAPID private key, regenerating: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  const generated = generateVapidKeys()
  let sealedPrivate = generated.privateKey
  try {
    sealedPrivate = sealSecret(generated.privateKey, VAPID_SEAL_PURPOSE)
  }
  catch {
    // In minimal test harnesses without APP_KEY, keep unsealed in private scratch DB.
  }
  opsKvSet(NS_VAPID, 'default', { publicKey: generated.publicKey, privateKey: sealedPrivate })
  return generated
}

export function getVapidPublicKey(): string {
  return getOrCreateVapidKeys().publicKey
}

function deviceKey(userId: number, deviceId: string): string {
  return `${userId}:${deviceId}`
}

function listStoredDevices(userId: number): StoredPushDevice[] {
  return opsKvList<StoredPushDevice>(NS_PUSH_SUBS, undefined, false, `${userId}:`)
    .map(row => row.value)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
}

function hostOf(endpoint: string): string {
  try {
    return new URL(endpoint).hostname
  }
  catch {
    return 'browser'
  }
}

export function listPushDevices(userId: number): PublicPushDevice[] {
  return listStoredDevices(userId).map(device => ({
    id: device.id,
    kind: device.kind,
    deviceLabel: device.deviceLabel,
    endpointHost: device.kind === 'web-push' ? hostOf(device.endpoint) : device.kind.toUpperCase(),
    createdAt: device.createdAt,
    lastUsedAt: device.lastUsedAt,
  }))
}

export function countPushDevices(userId: number): number {
  return listStoredDevices(userId).length
}

function cleanLabel(raw: string | undefined, fallback: string): string {
  const cleaned = String(raw ?? '').replace(/\s+/g, ' ').trim().slice(0, 80)
  return cleaned || fallback
}

function trimOldDevices(userId: number): void {
  const devices = listStoredDevices(userId)
  if (devices.length <= MAX_DEVICES_PER_USER)
    return
  const drop = devices.slice(MAX_DEVICES_PER_USER).map(d => deviceKey(userId, d.id))
  opsKvDeleteKeys(NS_PUSH_SUBS, drop)
}

/** Validates and stores a browser `PushSubscription.toJSON()` payload for `userId`. */
export function registerWebPushSubscription(
  userId: number,
  subscription: { endpoint?: string, keys?: { p256dh?: string, auth?: string } } | null | undefined,
  deviceLabel?: string,
  now = new Date(),
): { ok: true, device: PublicPushDevice } | { ok: false, message: string } {
  const endpoint = String(subscription?.endpoint ?? '').trim()
  const p256dh = String(subscription?.keys?.p256dh ?? '').trim()
  const auth = String(subscription?.keys?.auth ?? '').trim()
  if (!endpoint || endpoint.length > 2048 || !p256dh || !auth || p256dh.length > 256 || auth.length > 128)
    return { ok: false, message: 'Provide a valid browser push subscription with endpoint and encryption keys.' }

  let parsed: URL
  try {
    parsed = new URL(endpoint)
  }
  catch {
    return { ok: false, message: 'Push endpoint must be a valid HTTPS URL.' }
  }
  if (parsed.protocol !== 'https:')
    return { ok: false, message: 'Push endpoint must use HTTPS.' }

  const endpointHash = sha256Short(endpoint)
  const existing = listStoredDevices(userId).find(
    d => d.kind === 'web-push' && d.endpointHash === endpointHash,
  ) as StoredWebPushDevice | undefined

  const id = existing?.id ?? `wp_${randomUUID().replace(/-/g, '').slice(0, 16)}`
  const record: StoredWebPushDevice = {
    id,
    userId,
    kind: 'web-push',
    endpoint,
    endpointHash,
    keys: { p256dh, auth },
    deviceLabel: cleanLabel(deviceLabel, `Browser (${parsed.hostname})`),
    createdAt: existing?.createdAt ?? now.toISOString(),
    lastUsedAt: existing?.lastUsedAt ?? null,
  }
  opsKvSet(NS_PUSH_SUBS, deviceKey(userId, id), record, null, now.getTime())
  trimOldDevices(userId)
  return {
    ok: true,
    device: {
      id: record.id,
      kind: record.kind,
      deviceLabel: record.deviceLabel,
      endpointHost: parsed.hostname,
      createdAt: record.createdAt,
      lastUsedAt: record.lastUsedAt,
    },
  }
}

/** Validates and stores a native mobile/desktop push token (Expo, FCM, or APNs). */
export function registerNativePushToken(
  userId: number,
  driver: Exclude<PushDriver, 'web-push'>,
  token: string,
  deviceLabel?: string,
  now = new Date(),
): { ok: true, device: PublicPushDevice } | { ok: false, message: string } {
  const cleanToken = String(token ?? '').trim()
  if (!cleanToken || cleanToken.length < 16 || cleanToken.length > 512)
    return { ok: false, message: 'Provide a valid device push token.' }

  const tokenHash = sha256Short(`${driver}:${cleanToken}`)
  const existing = listStoredDevices(userId).find(
    d => d.kind === driver && d.tokenHash === tokenHash,
  ) as StoredNativePushDevice | undefined

  const id = existing?.id ?? `np_${randomUUID().replace(/-/g, '').slice(0, 16)}`
  const record: StoredNativePushDevice = {
    id,
    userId,
    kind: driver,
    token: cleanToken,
    tokenHash,
    deviceLabel: cleanLabel(deviceLabel, `${driver.toUpperCase()} device`),
    createdAt: existing?.createdAt ?? now.toISOString(),
    lastUsedAt: existing?.lastUsedAt ?? null,
  }
  opsKvSet(NS_PUSH_SUBS, deviceKey(userId, id), record, null, now.getTime())
  trimOldDevices(userId)
  return {
    ok: true,
    device: {
      id: record.id,
      kind: record.kind,
      deviceLabel: record.deviceLabel,
      endpointHost: driver.toUpperCase(),
      createdAt: record.createdAt,
      lastUsedAt: record.lastUsedAt,
    },
  }
}

/** Removes a device by id or by browser endpoint URL, scoped strictly to `userId`. */
export function removePushDevice(userId: number, idOrEndpoint: string): boolean {
  const target = String(idOrEndpoint ?? '').trim()
  if (!target)
    return false
  const devices = listStoredDevices(userId)
  const match = devices.find(d => d.id === target || (d.kind === 'web-push' && d.endpoint === target))
  if (!match)
    return false
  return opsKvDeleteKeys(NS_PUSH_SUBS, [deviceKey(userId, match.id)]) > 0
}

/** GDPR Art. 17 helper: wipes every push subscription registered by `userId`. */
export function eraseUserPushDevices(userId: number): number {
  const keys = listStoredDevices(userId).map(d => deviceKey(userId, d.id))
  return keys.length > 0 ? opsKvDeleteKeys(NS_PUSH_SUBS, keys) : 0
}

async function logPushDelivery(params: {
  userId: number
  recipient: string
  subject: string
  body: string
  status: 'sent' | 'failed'
  error?: string
  metadata?: Record<string, unknown>
}): Promise<void> {
  try {
    await recordNotificationDelivery({
      userId: params.userId,
      channel: 'push',
      recipient: params.recipient,
      subject: params.subject,
      body: params.body,
      status: params.status,
      sentAt: new Date().toISOString(),
      error: params.error,
      metadata: params.metadata,
    })
  }
  catch {
    // Delivery log is best-effort telemetry and must never break alerting.
  }
}

/**
 * Fans out a push notification to every active browser Web Push subscription
 * and native mobile device token registered for `userId`.
 */
export async function sendPushToUser(
  userId: number,
  payload: PushDispatchPayload,
  options: {
    now?: Date
    webPushSender?: typeof sendWebPush
    nativePushSender?: typeof sendNativePush
  } = {},
): Promise<PushDeliverySummary> {
  const devices = listStoredDevices(userId)
  const summary: PushDeliverySummary = { attempted: 0, delivered: 0, expiredRemoved: 0, errors: [] }
  if (devices.length === 0)
    return summary

  const now = options.now ?? new Date()
  const vapid = getOrCreateVapidKeys()
  const subject = vapidSubject()
  const sendBrowser = options.webPushSender ?? sendWebPush
  const sendMobile = options.nativePushSender ?? sendNativePush
  const urgent = payload.severity === 'critical' || payload.severity === 'high'

  const wirePayload = JSON.stringify({
    title: payload.title,
    body: payload.body,
    url: payload.url || '/dashboard/notifications',
    tag: payload.tag || `of-${payload.category || 'alert'}`,
    severity: payload.severity || 'info',
    category: payload.category || 'operations',
    farmId: payload.farmId ?? null,
  })

  for (const device of devices) {
    summary.attempted++
    if (device.kind === 'web-push') {
      try {
        const res = await sendBrowser({
          subscription: { endpoint: device.endpoint, keys: device.keys },
          payload: wirePayload,
          vapid,
          subject,
          urgency: urgent ? 'high' : 'normal',
          ttl: urgent ? 3600 : 86_400,
          topic: payload.tag?.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32) || undefined,
        })
        if (res.success) {
          summary.delivered++
          opsKvSet(NS_PUSH_SUBS, deviceKey(userId, device.id), { ...device, lastUsedAt: now.toISOString() }, null, now.getTime())
          await logPushDelivery({
            userId,
            recipient: `web-push:${hostOf(device.endpoint)}`,
            subject: payload.title,
            body: payload.body,
            status: 'sent',
            metadata: { deviceId: device.id, status: res.status, category: payload.category, farmId: payload.farmId },
          })
        }
        else {
          if (res.expired || isDeadPushToken(res)) {
            opsKvDeleteKeys(NS_PUSH_SUBS, [deviceKey(userId, device.id)])
            summary.expiredRemoved++
          }
          else {
            summary.errors.push(res.error || `HTTP ${res.status}`)
          }
          await logPushDelivery({
            userId,
            recipient: `web-push:${hostOf(device.endpoint)}`,
            subject: payload.title,
            body: payload.body,
            status: 'failed',
            error: res.error || `HTTP ${res.status}`,
            metadata: { deviceId: device.id, expired: res.expired, status: res.status },
          })
        }
      }
      catch (error) {
        const msg = error instanceof Error ? error.message : String(error)
        summary.errors.push(msg)
        await logPushDelivery({
          userId,
          recipient: `web-push:${hostOf(device.endpoint)}`,
          subject: payload.title,
          body: payload.body,
          status: 'failed',
          error: msg,
          metadata: { deviceId: device.id },
        })
      }
    }
    else {
      try {
        const res = await sendMobile(device.token, {
          title: payload.title,
          body: payload.body,
          priority: urgent ? 'high' : 'normal',
          sound: 'default',
          ...(payload.badge !== undefined ? { badge: payload.badge } : {}),
          data: {
            url: payload.url || '/dashboard/notifications',
            category: payload.category || 'operations',
            severity: payload.severity || 'info',
            ...(payload.farmId ? { farmId: String(payload.farmId) } : {}),
          },
        }, { driver: device.kind })
        if (res.success) {
          summary.delivered++
          opsKvSet(NS_PUSH_SUBS, deviceKey(userId, device.id), { ...device, lastUsedAt: now.toISOString() }, null, now.getTime())
          await logPushDelivery({
            userId,
            recipient: `${device.kind}:${device.id}`,
            subject: payload.title,
            body: payload.body,
            status: 'sent',
            metadata: { deviceId: device.id, provider: res.provider, messageId: res.messageId },
          })
        }
        else {
          if (isDeadPushToken(res)) {
            opsKvDeleteKeys(NS_PUSH_SUBS, [deviceKey(userId, device.id)])
            summary.expiredRemoved++
          }
          else {
            summary.errors.push(res.message || 'Push delivery failed')
          }
          await logPushDelivery({
            userId,
            recipient: `${device.kind}:${device.id}`,
            subject: payload.title,
            body: payload.body,
            status: 'failed',
            error: res.message,
            metadata: { deviceId: device.id, provider: res.provider },
          })
        }
      }
      catch (error) {
        const msg = error instanceof Error ? error.message : String(error)
        summary.errors.push(msg)
      }
    }
  }

  return summary
}
