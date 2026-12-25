/**
 * Browser Web Push subscription runtime (`PushManager` + `/sw.js` + VAPID).
 *
 * Kept in `resources/functions/` so `.stx` templates remain free of direct
 * `window`/`navigator` references while offering 1-click browser push setup.
 */

export type BrowserPushState = 'unsupported' | 'denied' | 'subscribed' | 'unsubscribed'

export interface PushActionResult {
  ok: boolean
  state: BrowserPushState
  message?: string
  deviceCount?: number
}

export function isBrowserPushSupported(): boolean {
  return typeof window !== 'undefined'
    && 'serviceWorker' in navigator
    && 'PushManager' in window
    && 'Notification' in window
}

function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4)
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/')
  const raw = window.atob(base64)
  const bytes = new Uint8Array(new ArrayBuffer(raw.length))
  for (let i = 0; i < raw.length; i++)
    bytes[i] = raw.charCodeAt(i)
  return bytes
}

async function ensureServiceWorker(): Promise<ServiceWorkerRegistration> {
  const existing = await navigator.serviceWorker.getRegistration('/')
  if (existing)
    return existing
  await navigator.serviceWorker.register('/sw.js', { scope: '/' })
  return await navigator.serviceWorker.ready
}

export async function currentBrowserPushState(): Promise<BrowserPushState> {
  if (!isBrowserPushSupported())
    return 'unsupported'
  if (Notification.permission === 'denied')
    return 'denied'
  try {
    const reg = await navigator.serviceWorker.getRegistration('/')
    if (!reg)
      return 'unsubscribed'
    const sub = await reg.pushManager.getSubscription()
    return sub ? 'subscribed' : 'unsubscribed'
  }
  catch {
    return 'unsubscribed'
  }
}

export async function enableBrowserPush(label?: string): Promise<PushActionResult> {
  if (!isBrowserPushSupported())
    return { ok: false, state: 'unsupported', message: 'Push notifications are not supported in this browser.' }

  const permission = Notification.permission === 'granted'
    ? 'granted'
    : await Notification.requestPermission()
  if (permission !== 'granted')
    return { ok: false, state: permission === 'denied' ? 'denied' : 'unsubscribed', message: 'Browser notification permission was not granted.' }

  try {
    const keyRes = await fetch('/api/notifications/push/vapid-key', { headers: { Accept: 'application/json' } })
    const keyJson = await keyRes.json().catch(() => null) as { ok?: boolean, publicKey?: string, message?: string } | null
    if (!keyRes.ok || !keyJson?.publicKey)
      return { ok: false, state: 'unsubscribed', message: keyJson?.message || 'Unable to load push key.' }

    const reg = await ensureServiceWorker()
    const existing = await reg.pushManager.getSubscription()
    const sub = existing ?? await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(keyJson.publicKey),
    })

    const subJson = sub.toJSON()
    const browserName = label || `${navigator.platform || 'Browser'} (${window.location.hostname})`
    const saveRes = await fetch('/api/notifications/push/subscribe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
      body: JSON.stringify({ subscription: subJson, label: browserName }),
    })
    const saveJson = await saveRes.json().catch(() => null) as { ok?: boolean, devices?: unknown[], message?: string } | null
    if (!saveRes.ok || !saveJson?.ok)
      return { ok: false, state: 'unsubscribed', message: saveJson?.message || 'Could not save push subscription.' }

    return { ok: true, state: 'subscribed', deviceCount: Array.isArray(saveJson.devices) ? saveJson.devices.length : undefined }
  }
  catch (error) {
    return { ok: false, state: 'unsubscribed', message: error instanceof Error ? error.message : 'Push setup failed.' }
  }
}

export async function disableBrowserPush(): Promise<PushActionResult> {
  if (!isBrowserPushSupported())
    return { ok: false, state: 'unsupported' }
  try {
    const reg = await navigator.serviceWorker.getRegistration('/')
    const sub = reg ? await reg.pushManager.getSubscription() : null
    if (sub) {
      const endpoint = sub.endpoint
      await sub.unsubscribe().catch(() => {})
      await fetch('/api/notifications/push/unsubscribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
        body: JSON.stringify({ endpoint }),
      }).catch(() => {})
    }
    return { ok: true, state: 'unsubscribed' }
  }
  catch (error) {
    return { ok: false, state: 'subscribed', message: error instanceof Error ? error.message : 'Could not disable push.' }
  }
}
