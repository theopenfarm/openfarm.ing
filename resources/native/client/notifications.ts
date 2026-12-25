import type { FarmProfile } from './profiles'
import { HttpRejectionError } from './session'

/**
 * Native mobile/desktop client helpers for Open Farming's multi-channel
 * notifications, device push registration (APNs / FCM / Expo), and Apple
 * ActivityKit Live Activities (`@stacksjs/push`).
 */

export type NativeLiveActivityKind = 'lone_worker' | 'herd_move' | 'flight'

export interface NativeNotificationItem {
  id: number
  type: string
  category: 'findings' | 'security' | 'herding' | 'weather' | 'operations'
  severity: 'critical' | 'high' | 'medium' | 'info'
  title: string
  body: string
  farmId: number | null
  farmName: string
  href: string
  readAt: string | null
  createdAt: string
}

export interface NativeLiveActivity {
  id: string
  farmId: number
  farmName: string
  kind: NativeLiveActivityKind
  entityId: string
  title: string
  href: string
  event: 'update' | 'end'
  state: Record<string, unknown>
  craftPayload: Record<string, unknown>
  updatedAt: string
  staleAt: string | null
  hasAppleToken: boolean
}

function nativeHeaders(profile: FarmProfile, json = false): Record<string, string> {
  const headers: Record<string, string> = { Accept: 'application/json' }
  if (profile.token)
    headers.Authorization = `Bearer ${profile.token}`
  if (json)
    headers['Content-Type'] = 'application/json'
  return headers
}

async function requestJson<T>(url: string, init: RequestInit): Promise<T> {
  const res = await fetch(url, init)
  const data = await res.json().catch(() => null) as Record<string, unknown> | null
  if (!res.ok)
    throw new HttpRejectionError(res.status, String(data?.message ?? `HTTP ${res.status}`))
  return (data ?? {}) as T
}

export async function fetchNativeNotifications(
  profile: FarmProfile,
  options: { limit?: number, unreadOnly?: boolean } = {},
): Promise<{
  items: NativeNotificationItem[]
  unreadCount: number
  snoozeUntil: string | null
  liveActivities: NativeLiveActivity[]
}> {
  const qs = new URLSearchParams()
  if (options.limit)
    qs.set('limit', String(options.limit))
  if (options.unreadOnly)
    qs.set('unread', '1')
  const suffix = qs.toString() ? `?${qs.toString()}` : ''
  return await requestJson(`${profile.url}/api/notifications${suffix}`, {
    method: 'GET',
    headers: nativeHeaders(profile),
  })
}

export async function markNativeNotificationRead(
  profile: FarmProfile,
  target: number | 'all',
): Promise<{ ok: boolean, unreadCount: number }> {
  return await requestJson(`${profile.url}/api/notifications/read`, {
    method: 'POST',
    headers: nativeHeaders(profile, true),
    body: JSON.stringify(target === 'all' ? { all: true } : { id: target }),
  })
}

export async function registerNativeDevicePush(
  profile: FarmProfile,
  params: { driver: 'apns' | 'fcm' | 'expo', token: string, label?: string },
): Promise<{ ok: boolean }> {
  return await requestJson(`${profile.url}/api/notifications/push/subscribe`, {
    method: 'POST',
    headers: nativeHeaders(profile, true),
    body: JSON.stringify(params),
  })
}

/**
 * Registers the Craft iOS bridge's rotating ActivityKit push token
 * (`liveActivity.pushToken(id)`) with Open Farming so server-side updates
 * stream straight to the Lock Screen and Dynamic Island.
 */
export async function registerNativeLiveActivity(
  profile: FarmProfile,
  params: { farmId: number, kind: NativeLiveActivityKind, entityId: string, pushToken: string, label?: string },
): Promise<{ ok: boolean, registration: { id: string } }> {
  return await requestJson(`${profile.url}/api/live-activities/register`, {
    method: 'POST',
    headers: nativeHeaders(profile, true),
    body: JSON.stringify({
      farm_id: params.farmId,
      kind: params.kind,
      entity_id: params.entityId,
      push_token: params.pushToken,
      label: params.label,
    }),
  })
}

export async function unregisterNativeLiveActivity(
  profile: FarmProfile,
  id: string,
): Promise<{ ok: boolean, removed: boolean }> {
  return await requestJson(`${profile.url}/api/live-activities/unregister`, {
    method: 'POST',
    headers: nativeHeaders(profile, true),
    body: JSON.stringify({ id }),
  })
}

export async function fetchNativeLiveActivities(
  profile: FarmProfile,
): Promise<{ ok: boolean, activities: NativeLiveActivity[] }> {
  return await requestJson(`${profile.url}/api/live-activities`, {
    method: 'GET',
    headers: nativeHeaders(profile),
  })
}
