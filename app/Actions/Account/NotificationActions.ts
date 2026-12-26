import type { NotificationCategory, NotificationPreferenceChannel } from '../../Support/notifications/inbox'
import { Action } from '@stacksjs/actions'
import { config } from '@stacksjs/config'
import { mail } from '@stacksjs/email'
import { rateLimit } from '@stacksjs/router'
import { localizedSiteUrl } from '../../Mail/AccountEmails'
import { accountPreferences, requestLocale } from '../../Support/account-preferences'
import { accessibleFarmsFor } from '../../Support/dashboard'
import { holdingId } from '../../Support/farmer-ownership'
import { seeOther, wantsHtml } from '../../Support/formResponse'
import { canImpersonateUsers } from '../../Support/impersonation'
import { escapeMarkup } from '../../Support/markup'
import { deliverDueAlerts } from '../../Support/notifications/alerts'
import { waitingDeliveries } from '../../Support/notifications/outbox'
import {
  clearNotificationSnooze,
  createInboxNotification,
  deleteInboxItem,
  deleteReadInboxItems,
  getNotificationSnoozeUntil,
  getUserNotificationPreferences,
  listRecentDeliveriesForUser,
  listUserInbox,
  liveAttentionForUser,
  markAllInboxRead,
  markCategoryInboxRead,
  markInboxRead,
  NOTIFICATION_CATEGORIES,
  NOTIFICATION_CHANNELS,
  saveUserNotificationPreferences,
  setNotificationSnooze,
  unreadInboxCount,
} from '../../Support/notifications/inbox'
import { listActiveLiveActivitiesForUser } from '../../Support/notifications/live-activity'
import {
  getVapidPublicKey,
  listPushDevices,
  registerNativePushToken,
  registerWebPushSubscription,
  removePushDevice,
  sendPushToUser,
} from '../../Support/notifications/push'
import { isSameOriginRequest, sameOriginRejection } from '../../Support/sameOrigin'
import { userFromNativeRequest } from '../../Support/session'
import { translationsFor } from '../../Support/translations'

const PRIVATE_JSON: Record<string, string> = {
  'Cache-Control': 'private, no-store',
  'Vary': 'Cookie, Authorization',
}

function unauth(request: RequestInstance): Response {
  return wantsHtml(request)
    ? seeOther('/login?next=%2Fdashboard%2Fnotifications', request)
    : Response.json({ ok: false, code: 'unauthorized', message: 'Sign in required.' }, { status: 401, headers: PRIVATE_JSON })
}

/** `GET /api/notifications` — returns the signed-in user's inbox, unread count, live holding attention summary, preferences, and push devices. */
export const NotificationIndexAction = new Action({
  name: 'NotificationIndexAction',
  description: 'List notifications, unread counts, live holding attention, and delivery channel status for the signed-in account',
  method: 'GET',

  async handle(request: RequestInstance) {
    const farmer = await userFromNativeRequest(request as unknown as { headers: Headers, method?: string, url?: string })
    if (!farmer?.id)
      return unauth(request)

    const rawUrl = String((request as unknown as { url?: string }).url ?? '')
    let limit = 25
    let unreadOnly = false
    let urgentOnly = false
    let category: NotificationCategory | null = null
    try {
      const sp = new URL(rawUrl, 'https://openfarm.ing').searchParams
      const rawLimit = Number(sp.get('limit') ?? 25)
      if (Number.isFinite(rawLimit) && rawLimit > 0)
        limit = Math.min(100, Math.floor(rawLimit))
      unreadOnly = sp.get('unread') === '1' || sp.get('unread') === 'true'
      urgentOnly = sp.get('severity') === 'urgent' || sp.get('urgent') === '1' || sp.get('urgent') === 'true'
      const rawCat = String(sp.get('category') ?? '').trim().toLowerCase()
      if ((NOTIFICATION_CATEGORIES as readonly string[]).includes(rawCat))
        category = rawCat as NotificationCategory
    }
    catch {}

    const [inbox, attention, preferences, deliveries, liveActivities, canFlushOutbox, holdings] = await Promise.all([
      listUserInbox(farmer.id, { limit, unreadOnly, urgentOnly, category }),
      liveAttentionForUser(farmer.id, farmer.email, farmer.emailVerified),
      getUserNotificationPreferences(farmer.id),
      listRecentDeliveriesForUser(farmer.id, 15),
      listActiveLiveActivitiesForUser(farmer.id, farmer.email, farmer.emailVerified, requestLocale(request)),
      farmer.impersonation ? Promise.resolve(false) : canImpersonateUsers(farmer.id),
      accessibleFarmsFor(farmer.id, farmer.email, farmer.emailVerified),
    ])

    const pendingOutboxCount = canFlushOutbox
      ? waitingDeliveries().filter(d => !d.concealed).length
      : holdings.reduce((sum, h) => sum + waitingDeliveries(h.id).filter(d => !d.concealed).length, 0)

    return Response.json({
      ok: true,
      items: inbox.items,
      unreadCount: inbox.unreadCount,
      urgentUnreadCount: inbox.urgentUnreadCount,
      totalCount: inbox.totalCount,
      attention,
      preferences,
      snoozeUntil: getNotificationSnoozeUntil(farmer.id),
      deliveries,
      liveActivities,
      pushDevices: listPushDevices(farmer.id),
      pendingOutboxCount,
      canFlushOutbox,
      vapidPublicKey: getVapidPublicKey(),
    }, { status: 200, headers: PRIVATE_JSON })
  },
})

/** `POST /api/notifications/read` — mark one notification or all notifications as read. */
export const NotificationMarkReadAction = new Action({
  name: 'NotificationMarkReadAction',
  description: 'Mark one or all in-app notifications as read',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()
    await rateLimit('notifications-read', 60).per('minute')

    const farmer = await userFromNativeRequest(request as unknown as { headers: Headers, method?: string, url?: string })
    if (!farmer?.id)
      return unauth(request)

    const all = String(request.get('all') ?? '').trim()
    const rawCat = String(request.get('category') ?? '').trim().toLowerCase()
    if (all === '1' || all === 'true') {
      await markAllInboxRead(farmer.id)
    }
    else if ((NOTIFICATION_CATEGORIES as readonly string[]).includes(rawCat)) {
      await markCategoryInboxRead(farmer.id, rawCat as NotificationCategory)
    }
    else {
      const id = holdingId(request.get('id'))
      if (!id) {
        return wantsHtml(request)
          ? seeOther('/dashboard/notifications?e=invalid', request)
          : Response.json({ ok: false, code: 'invalid_id', message: 'Provide a valid notification id, category, or all=1.' }, { status: 422, headers: PRIVATE_JSON })
      }
      await markInboxRead(farmer.id, id)
    }

    const unreadCount = await unreadInboxCount(farmer.id)
    return wantsHtml(request)
      ? seeOther('/dashboard/notifications?ok=read', request)
      : Response.json({ ok: true, unreadCount }, { status: 200, headers: PRIVATE_JSON })
  },
})

/** `POST /api/notifications/delete` — dismiss/delete one notification from the user's inbox. */
export const NotificationDeleteAction = new Action({
  name: 'NotificationDeleteAction',
  description: 'Delete one notification from the signed-in user inbox',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()
    await rateLimit('notifications-delete', 60).per('minute')

    const farmer = await userFromNativeRequest(request as unknown as { headers: Headers, method?: string, url?: string })
    if (!farmer?.id)
      return unauth(request)

    const clearRead = String(request.get('clear_read') ?? request.get('clearRead') ?? '').trim().toLowerCase()
    if (clearRead === '1' || clearRead === 'true') {
      const removed = await deleteReadInboxItems(farmer.id)
      const unreadCount = await unreadInboxCount(farmer.id)
      return wantsHtml(request)
        ? seeOther('/dashboard/notifications?ok=cleared_read', request)
        : Response.json({ ok: true, removed, unreadCount }, { status: 200, headers: PRIVATE_JSON })
    }

    const id = holdingId(request.get('id'))
    if (!id) {
      return wantsHtml(request)
        ? seeOther('/dashboard/notifications?e=invalid', request)
        : Response.json({ ok: false, code: 'invalid_id', message: 'Provide a valid notification id or clear_read=1.' }, { status: 422, headers: PRIVATE_JSON })
    }

    await deleteInboxItem(farmer.id, id)
    const unreadCount = await unreadInboxCount(farmer.id)
    return wantsHtml(request)
      ? seeOther('/dashboard/notifications?ok=deleted', request)
      : Response.json({ ok: true, unreadCount }, { status: 200, headers: PRIVATE_JSON })
  },
})

/** `POST /api/notifications/preferences` — save per-category in-app, email, and push preferences. */
export const NotificationPreferencesAction = new Action({
  name: 'NotificationPreferencesAction',
  description: 'Update notification channel preferences per category',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()
    await rateLimit('notifications-prefs', 30).per('minute')

    const farmer = await userFromNativeRequest(request as unknown as { headers: Headers, method?: string, url?: string })
    if (!farmer?.id)
      return unauth(request)

    const jsonPrefs = request.get('preferences') as Record<string, Record<string, unknown>> | null | undefined
    const updates: Partial<Record<NotificationCategory, Partial<Record<NotificationPreferenceChannel, boolean>>>> = {}

    if (jsonPrefs && typeof jsonPrefs === 'object') {
      for (const cat of NOTIFICATION_CATEGORIES) {
        const entry = jsonPrefs[cat]
        if (!entry || typeof entry !== 'object')
          continue
        updates[cat] = {}
        for (const ch of NOTIFICATION_CHANNELS) {
          if (typeof entry[ch] === 'boolean')
            updates[cat]![ch] = entry[ch] as boolean
        }
      }
    }
    else {
      // HTML checkbox form: unchecked boxes are omitted, so every pair is read explicitly.
      for (const cat of NOTIFICATION_CATEGORIES) {
        updates[cat] = {}
        for (const ch of NOTIFICATION_CHANNELS) {
          const val = request.get(`pref_${cat}_${ch}`)
          updates[cat]![ch] = val === '1' || val === 'on' || val === 'true' || val === true
        }
      }
    }

    const preferences = await saveUserNotificationPreferences(farmer.id, updates)
    return wantsHtml(request)
      ? seeOther('/dashboard/notifications?ok=prefs_saved#channels', request)
      : Response.json({ ok: true, preferences }, { status: 200, headers: PRIVATE_JSON })
  },
})

/** `GET /api/notifications/push/vapid-key` — returns the public VAPID key for browser PushManager subscription. */
export const PushVapidKeyAction = new Action({
  name: 'PushVapidKeyAction',
  description: 'Return the Web Push VAPID public key for browser subscription',
  method: 'GET',

  async handle(request: RequestInstance) {
    const farmer = await userFromNativeRequest(request as unknown as { headers: Headers, method?: string, url?: string })
    if (!farmer?.id)
      return unauth(request)
    return Response.json({ ok: true, publicKey: getVapidPublicKey() }, { status: 200, headers: PRIVATE_JSON })
  },
})

/** `POST /api/notifications/push/subscribe` — register a browser Web Push subscription or native Expo/FCM/APNs device token. */
export const PushSubscribeAction = new Action({
  name: 'PushSubscribeAction',
  description: 'Subscribe a browser or mobile device for push notifications',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()
    await rateLimit('notifications-push-sub', 20).per('minute')

    const farmer = await userFromNativeRequest(request as unknown as { headers: Headers, method?: string, url?: string })
    if (!farmer?.id)
      return unauth(request)

    const label = String(request.get('label') ?? '').trim() || undefined
    const driver = String(request.get('driver') ?? '').trim().toLowerCase()
    const rawToken = String(request.get('token') ?? '').trim()

    let saved: ReturnType<typeof registerWebPushSubscription>
    if ((driver === 'expo' || driver === 'fcm' || driver === 'apns') && rawToken) {
      saved = registerNativePushToken(farmer.id, driver, rawToken, label)
    }
    else {
      const sub = (request.get('subscription') ?? {
        endpoint: request.get('endpoint'),
        keys: {
          p256dh: request.get('p256dh'),
          auth: request.get('auth'),
        },
      }) as { endpoint?: string, keys?: { p256dh?: string, auth?: string } }
      saved = registerWebPushSubscription(farmer.id, sub, label)
    }

    if (!saved.ok)
      return Response.json({ ok: false, code: 'invalid_subscription', message: saved.message }, { status: 422, headers: PRIVATE_JSON })

    return Response.json({
      ok: true,
      device: saved.device,
      devices: listPushDevices(farmer.id),
    }, { status: 201, headers: PRIVATE_JSON })
  },
})

/** `POST /api/notifications/push/unsubscribe` — remove a subscribed push device for the signed-in user. */
export const PushUnsubscribeAction = new Action({
  name: 'PushUnsubscribeAction',
  description: 'Unsubscribe a browser or mobile device from push notifications',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()
    await rateLimit('notifications-push-unsub', 30).per('minute')

    const farmer = await userFromNativeRequest(request as unknown as { headers: Headers, method?: string, url?: string })
    if (!farmer?.id)
      return unauth(request)

    const target = String(request.get('id') ?? request.get('endpoint') ?? '').trim()
    const removed = removePushDevice(farmer.id, target)
    return wantsHtml(request)
      ? seeOther('/dashboard/notifications?ok=device_removed#channels', request)
      : Response.json({ ok: true, removed, devices: listPushDevices(farmer.id) }, { status: 200, headers: PRIVATE_JSON })
  },
})

/** `POST /api/notifications/test` — send a real end-to-end test notification across in-app inbox, email, and registered push devices. */
export const NotificationTestAction = new Action({
  name: 'NotificationTestAction',
  description: 'Send a test notification to your inbox, email address, and subscribed push devices',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()
    await rateLimit('notifications-test', 6).per('minute')

    const farmer = await userFromNativeRequest(request as unknown as { headers: Headers, method?: string, url?: string })
    if (!farmer?.id)
      return unauth(request)

    const prefs = await accountPreferences(farmer.id).catch(() => ({ locale: 'en' as const, weeklyDigest: true }))
    const locale = prefs.locale
    const copy = translationsFor(locale).notificationsCenter
    const title = copy.testTitle
    const body = copy.testBody

    const inboxItem = await createInboxNotification(farmer.id, {
      type: 'notification.test',
      category: 'operations',
      severity: 'info',
      title,
      body,
      href: '/dashboard/notifications',
    })

    let emailSent = false
    let emailError: string | undefined
    if (farmer.email && farmer.emailVerified) {
      try {
        const configured = String(config.app.url || 'https://openfarm.ing')
        const site = configured.startsWith('http') ? configured : `https://${configured}`
        const url = localizedSiteUrl(new URL('/dashboard/notifications', site).href, locale)
        await mail.sendOrFail({
          tag: 'transactional',
          to: farmer.email,
          subject: title,
          text: `${title}\n\n${body}\n\n${url}`,
          html: `<div lang="${locale}" style="font-family:system-ui,-apple-system,sans-serif;max-width:580px;margin:0 auto;color:#10160d;"><p style="background:#a84011;color:#ffffff;padding:8px 12px;border-radius:6px;font-weight:700;margin:0 0 12px;">${escapeMarkup(title)}</p><p style="margin:0 0 14px;">${escapeMarkup(body)}</p><p><a href="${escapeMarkup(url)}" style="display:inline-block;padding:10px 14px;background:#a84011;color:#ffffff;text-decoration:none;border-radius:6px;font-weight:600;">${escapeMarkup(copy.openInbox)}</a></p></div>`,
        })
        emailSent = true
      }
      catch (error) {
        emailError = error instanceof Error ? error.message : String(error)
      }
    }

    const push = await sendPushToUser(farmer.id, {
      title,
      body,
      url: '/dashboard/notifications',
      tag: 'openfarming-test',
      severity: 'info',
      category: 'operations',
    })

    const email = emailSent ? 'sent' : emailError ? 'failed' : 'unconfirmed'
    return wantsHtml(request)
      ? seeOther(`/dashboard/notifications?ok=test_sent&email=${email}&push=${push.delivered}&devices=${push.attempted}`, request)
      : Response.json({
          ok: true,
          inboxId: inboxItem?.id ?? null,
          emailSent,
          ...(emailError ? { emailError } : {}),
          push,
        }, { status: 200, headers: PRIVATE_JSON })
  },
})

/** `POST /api/notifications/snooze` — temporarily pause non-life-safety email & push alerts (0 clears snooze). */
export const NotificationSnoozeAction = new Action({
  name: 'NotificationSnoozeAction',
  description: 'Temporarily snooze non-life-safety email and push notifications',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()
    await rateLimit('notifications-snooze', 30).per('minute')

    const farmer = await userFromNativeRequest(request as unknown as { headers: Headers, method?: string, url?: string })
    if (!farmer?.id)
      return unauth(request)

    const rawMinutes = Number(request.get('minutes') ?? 0)
    const snoozeUntil = rawMinutes > 0
      ? setNotificationSnooze(farmer.id, rawMinutes)
      : (clearNotificationSnooze(farmer.id), null)

    return wantsHtml(request)
      ? seeOther(`/dashboard/notifications?ok=${snoozeUntil ? 'snoozed' : 'snooze_cleared'}#channels`, request)
      : Response.json({ ok: true, snoozeUntil }, { status: 200, headers: PRIVATE_JSON })
  },
})

/** `POST /api/notifications/flush` — platform super-admin trigger to flush due alert outbox deliveries immediately. */
export const NotificationOutboxFlushAction = new Action({
  name: 'NotificationOutboxFlushAction',
  description: 'Flush due email, push, and webhook deliveries from the alert outbox (platform super-admin only)',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()
    await rateLimit('notifications-flush', 10).per('minute')

    const farmer = await userFromNativeRequest(request as unknown as { headers: Headers, method?: string, url?: string })
    if (!farmer?.id)
      return unauth(request)

    if (farmer.impersonation || !(await canImpersonateUsers(farmer.id))) {
      return wantsHtml(request)
        ? seeOther('/dashboard/notifications?e=forbidden#channels', request)
        : Response.json({ ok: false, code: 'forbidden', message: 'Platform super-admin access required.' }, { status: 403, headers: PRIVATE_JSON })
    }

    const stats = await deliverDueAlerts()
    return wantsHtml(request)
      ? seeOther('/dashboard/notifications?ok=flushed#channels', request)
      : Response.json({ ok: true, ...stats }, { status: 200, headers: PRIVATE_JSON })
  },
})

/** `GET /api/notifications/export` — downloadable JSON digest of the signed-in user's inbox, preferences, devices, and delivery receipts. */
export const NotificationExportAction = new Action({
  name: 'NotificationExportAction',
  description: 'Export the signed-in user notification history and delivery receipts as JSON',
  method: 'GET',

  async handle(request: RequestInstance) {
    await rateLimit('notifications-export', 30).per('minute')
    const farmer = await userFromNativeRequest(request as unknown as { headers: Headers, method?: string, url?: string })
    if (!farmer?.id)
      return unauth(request)

    const [inbox, preferences, deliveries] = await Promise.all([
      listUserInbox(farmer.id, { limit: 100 }),
      getUserNotificationPreferences(farmer.id),
      listRecentDeliveriesForUser(farmer.id, 50),
    ])

    const payload = {
      exportedAt: new Date().toISOString(),
      account: { id: farmer.id, email: farmer.email },
      unreadCount: inbox.unreadCount,
      totalCount: inbox.totalCount,
      snoozeUntil: getNotificationSnoozeUntil(farmer.id),
      preferences,
      pushDevices: listPushDevices(farmer.id),
      items: inbox.items,
      deliveries,
    }

    return new Response(`${JSON.stringify(payload, null, 2)}\n`, {
      status: 200,
      headers: {
        ...PRIVATE_JSON,
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Disposition': 'attachment; filename="openfarming-notifications.json"',
      },
    })
  },
})
