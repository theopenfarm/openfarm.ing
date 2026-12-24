import type { HoldingWebhookSubscription } from '../../app/Support/integrations/webhooks'
import { createHmac } from 'node:crypto'
import { describe, expect, it, setSystemTime } from 'bun:test'
import {
  buildSignedHoldingWebhook,
  controlRoomSigningSecret,
  deleteHoldingWebhook,
  encryptStoredWebhookSecrets,
  listWebhookReceiptsForFarm,
  listWebhooksForFarm,
  registerHoldingWebhook,
  resumeHoldingWebhook,
  rotateHoldingWebhookSecret,
  testHoldingWebhook,
} from '../../app/Support/integrations/webhooks'
import { getAlertRoutingRule, quietHoursEnd } from '../../app/Support/notifications/alert-routing'
import { deliverDueAlerts } from '../../app/Support/notifications/alerts'
import { attemptDelivery, DELIVERY_BACKOFF_SECONDS, deliveryOutcomes, enqueueDelivery, waitingDeliveries } from '../../app/Support/notifications/outbox'
import { fanOutSecurityEvent } from '../../app/Support/security/fanout'
import { listHoldingAudit } from '../../app/Support/security/holding-audit'
import { opsKvGet, opsKvSet } from '../../app/Support/sqlite-kv'

// Ahead of the real clock, which decides when a stored outcome has expired.
const T0 = new Date('2027-07-01T10:00:00Z')
const after = (seconds: number) => new Date(T0.getTime() + seconds * 1000)

interface Post { url: string, headers: Headers, body: string }

/** A receiver that answers what `status` says and keeps what it got. */
function receiver(status: () => number = () => 200): { posts: Post[], fetchImpl: typeof fetch } {
  const posts: Post[] = []
  const fetchImpl = (async (url: string, init: RequestInit) => {
    posts.push({ url: String(url), headers: new Headers(init.headers), body: String(init.body) })
    return new Response('', { status: status() })
  }) as unknown as typeof fetch
  return { posts, fetchImpl }
}

function hookOn(farmId: number, events = ['security.mode_changed'], label = 'Receiver', actor?: string): HoldingWebhookSubscription & { plainSecret: string } {
  const registered = registerHoldingWebhook({ farmId, label, url: `https://${label.toLowerCase()}.example.de/hook`, events, actor })
  if (!registered.ok)
    throw new Error(registered.error)
  return { ...registered.subscription, plainSecret: registered.secret }
}

const stored = (farmId: number) => opsKvGet<HoldingWebhookSubscription[]>('webhooks:subs', String(farmId))!
const shown = (farmId: number) => listWebhooksForFarm(farmId)[0]!
const switchMode = (farmId: number, options: { now: Date, fetchImpl: typeof fetch }) => fanOutSecurityEvent('security.mode_changed', { farm_id: farmId, security_mode: 'night_armed' }, options)

describe('webhook signing secrets', () => {
  it('are sealed at rest when a webhook is added, rotated or changed, and still sign', async () => {
    const farmId = 98_001
    const hook = hookOn(farmId)
    const rotated = rotateHoldingWebhookSecret(farmId, hook.id)
    resumeHoldingWebhook(farmId, hook.id)
    if (!rotated.ok)
      throw new Error(rotated.error)
    expect(stored(farmId)[0]!.secret).toStartWith('enc:v1:')
    expect(stored(farmId)[0]!.previousSecret).toStartWith('enc:v1:')
    expect(JSON.stringify(stored(farmId))).not.toContain('whsec_')

    // Both the new and the previous secret sign during the grace period.
    const { posts, fetchImpl } = receiver()
    await switchMode(farmId, { now: new Date(), fetchImpl })
    const stamp = posts[0]!.headers.get('X-OpenFarming-Timestamp')
    for (const secret of [rotated.secret, hook.plainSecret])
      expect(posts[0]!.headers.get('X-OpenFarming-Signature')).toContain(createHmac('sha256', secret).update(`${stamp}.${posts[0]!.body}`).digest('hex'))
  })

  it('stored in the clear before are sealed once, and keep signing the same way', async () => {
    const farmId = 98_002
    const hook = hookOn(farmId)
    opsKvSet('webhooks:subs', String(farmId), [{ ...stored(farmId)[0]!, secret: hook.plainSecret }], null)
    expect(encryptStoredWebhookSecrets()).toBe(1)
    expect(JSON.stringify(stored(farmId))).not.toContain(hook.plainSecret)
    expect(encryptStoredWebhookSecrets()).toBe(0)

    const { posts, fetchImpl } = receiver()
    await switchMode(farmId, { now: T0, fetchImpl })
    const stamp = posts[0]!.headers.get('X-OpenFarming-Timestamp')
    expect(posts[0]!.headers.get('X-OpenFarming-Signature')).toContain(createHmac('sha256', hook.plainSecret).update(`${stamp}.${posts[0]!.body}`).digest('hex'))
  })

  it('that can no longer be read stop only the webhook they belong to', async () => {
    const farmId = 98_003
    hookOn(farmId, undefined, 'Broken')
    hookOn(farmId, undefined, 'Working')
    const [broken, working] = stored(farmId)
    opsKvSet('webhooks:subs', String(farmId), [{ ...broken, secret: 'enc:v1:AAAA:BBBB:CCCC' }, working], null)
    expect(listWebhooksForFarm(farmId).map(hook => hook.secretPreview === null)).toEqual([true, false])
    const { posts, fetchImpl } = receiver()
    await switchMode(farmId, { now: T0, fetchImpl })
    expect(posts.map(post => post.url)).toEqual(['https://working.example.de/hook'])
    expect(listWebhookReceiptsForFarm(farmId).find(receipt => !receipt.ok)?.error).toContain('Rotate it')
  })
})

describe('webhook deliveries', () => {
  it('retry a failed one on its schedule, under one delivery id, until it is accepted once', async () => {
    const farmId = 98_010
    hookOn(farmId)
    let up = false
    const { posts, fetchImpl } = receiver(() => up ? 204 : 503)
    await switchMode(farmId, { now: T0, fetchImpl })
    expect(posts).toHaveLength(1)
    expect(listWebhookReceiptsForFarm(farmId)[0]).toMatchObject({ ok: false, status: 503, attempt: 1, nextRetryDelaySeconds: 30 })

    await deliverDueAlerts({ farmId, now: after(29), fetchImpl })
    expect(posts).toHaveLength(1)
    await deliverDueAlerts({ farmId, now: after(30), fetchImpl })
    expect(listWebhookReceiptsForFarm(farmId)[0]).toMatchObject({ ok: false, attempt: 2, nextRetryDelaySeconds: 60 })

    up = true
    await deliverDueAlerts({ farmId, now: after(90), fetchImpl })
    expect(listWebhookReceiptsForFarm(farmId)[0]).toMatchObject({ ok: true, status: 204, attempt: 3, nextRetryDelaySeconds: null })
    await deliverDueAlerts({ farmId, now: after(9_000), fetchImpl })
    expect(posts).toHaveLength(3)
    expect(new Set(posts.map(post => post.headers.get('X-OpenFarming-Delivery'))).size).toBe(1)
    expect(waitingDeliveries(farmId)).toEqual([])
  })

  it('give up after the last attempt and record that it was never accepted', async () => {
    const farmId = 98_011
    hookOn(farmId)
    const { posts, fetchImpl } = receiver(() => 500)
    let now = T0
    await switchMode(farmId, { now, fetchImpl })
    for (const wait of [...DELIVERY_BACKOFF_SECONDS, 86_400]) {
      now = new Date(now.getTime() + wait * 1000)
      await deliverDueAlerts({ farmId, now, fetchImpl })
    }
    expect(posts).toHaveLength(DELIVERY_BACKOFF_SECONDS.length + 1)
    expect(waitingDeliveries(farmId)).toEqual([])
    expect(deliveryOutcomes(farmId, 'security.mode_changed:')).toMatchObject([{ accepted: false, attempts: DELIVERY_BACKOFF_SECONDS.length + 1, error: 'HTTP 500' }])
  })

  it('send the same event once however often it is raised', async () => {
    const farmId = 98_012
    hookOn(farmId, ['incident.created'])
    const { posts, fetchImpl } = receiver()
    for (const minute of [0, 1, 60])
      await fanOutSecurityEvent('incident.created', { id: 5, farm_id: farmId, severity: 'critical', threat_kind: 'fire_hotspot' }, { now: after(minute * 60), fetchImpl })
    expect(posts).toHaveLength(1)
  })

  it('are attempted by one worker at a time, and again when a worker dies', async () => {
    const farmId = 98_013
    enqueueDelivery({ farmId, id: 'x', channel: 'webhook', target: 'w', event: 'incident.created', payload: {} }, { now: T0 })
    let sends = 0
    const slow = async () => {
      sends++
      await Bun.sleep(20)
      return { accepted: true }
    }
    const both = await Promise.all([attemptDelivery(farmId, 'x', slow, T0), attemptDelivery(farmId, 'x', slow, T0)])
    expect(sends).toBe(1)
    expect(both.filter(Boolean)).toHaveLength(1)

    enqueueDelivery({ farmId, id: 'y', channel: 'webhook', target: 'w', event: 'incident.created', payload: {} }, { now: T0 })
    void attemptDelivery(farmId, 'y', () => new Promise(() => {}), T0)
    expect(await attemptDelivery(farmId, 'y', slow, after(60))).toBeNull()
    expect((await attemptDelivery(farmId, 'y', slow, after(121)))?.result.accepted).toBe(true)
  })

  it('reads the clock for each delivery, so one late in a long run is not sent twice', async () => {
    const farmId = 9_914
    enqueueDelivery({ farmId, id: 'late', channel: 'email', target: 'owner', event: 'emergency.halt', payload: {} }, { now: T0 })
    const started = Date.now()
    try {
      // The run began a while ago; the delivery takes a minute and a half and is refused.
      setSystemTime(new Date(started + 180_000))
      await attemptDelivery(farmId, 'late', async () => {
        setSystemTime(new Date(started + 270_000))
        return { accepted: false }
      })
      const [waiting] = waitingDeliveries(farmId).filter(item => item.id === 'late')
      expect(waiting!.nextAttemptAtMs).toBeGreaterThanOrEqual(started + 270_000 + 30_000)
      void attemptDelivery(farmId, 'late', () => new Promise(() => {}), new Date(started + 400_000))
      expect(await attemptDelivery(farmId, 'late', async () => ({ accepted: true }), new Date(started + 500_000))).toBeNull()
    }
    finally {
      setSystemTime()
    }
  })
})

describe('a failing webhook', () => {
  it('is paused by five failed events, not by the retries of one, and resumes on request', async () => {
    const farmId = 98_020
    const hook = hookOn(farmId)
    const { posts, fetchImpl } = receiver(() => 502)
    await switchMode(farmId, { now: T0, fetchImpl })
    for (const seconds of [30, 90, 210, 510, 1_410])
      await deliverDueAlerts({ farmId, now: after(seconds), fetchImpl })
    expect(posts).toHaveLength(6)
    expect(shown(farmId)).toMatchObject({ active: true, consecutiveFailures: 1 })

    for (let i = 0; i < 4; i++)
      await switchMode(farmId, { now: after(1_411), fetchImpl })
    expect(shown(farmId)).toMatchObject({ active: false, consecutiveFailures: 5 })
    const before = posts.length
    await switchMode(farmId, { now: after(1_412), fetchImpl })
    expect(posts).toHaveLength(before)

    expect(resumeHoldingWebhook(farmId, hook.id, 'ana@farm.test')).toBe(true)
    expect(shown(farmId)).toMatchObject({ active: true, consecutiveFailures: 0, pausedReason: null })
    expect(resumeHoldingWebhook(farmId, 'wh_unknown')).toBe(false)
  })

  it('is reached by a live test while paused, and set working by one that is accepted', async () => {
    const farmId = 98_021
    const hook = hookOn(farmId)
    const down = receiver(() => 500)
    for (let i = 0; i < 5; i++)
      await switchMode(farmId, { now: T0, fetchImpl: down.fetchImpl })
    expect(shown(farmId).active).toBe(false)

    const failed = await testHoldingWebhook(farmId, hook.id, { live: true, fetchImpl: down.fetchImpl, now: T0 })
    expect(failed).toMatchObject({ ok: false, sent: true, receipt: { ok: false, status: 500 } })
    expect(shown(farmId).active).toBe(false)

    const up = receiver()
    expect(await testHoldingWebhook(farmId, hook.id, { live: true, fetchImpl: up.fetchImpl, now: T0 })).toMatchObject({ ok: true, sent: true })
    expect(up.posts).toHaveLength(1)
    expect(up.posts[0]!.body).toContain('"test":true')
    expect(shown(farmId).active).toBe(true)
    expect(await testHoldingWebhook(farmId, 'wh_unknown', { live: true, fetchImpl: up.fetchImpl })).toMatchObject({ ok: false, sent: false, status: 404 })
  })

  it('is not marked healthy or recorded by a dry run, which sends nothing', async () => {
    const farmId = 98_022
    const hook = hookOn(farmId)
    const { posts, fetchImpl } = receiver()
    expect(await testHoldingWebhook(farmId, hook.id, { live: false, fetchImpl })).toMatchObject({ sent: false })
    expect(posts).toEqual([])
    expect(listWebhookReceiptsForFarm(farmId)).toEqual([])
    expect(shown(farmId).lastDeliveredAt ?? null).toBeNull()
  })
})

it('names the person who changed a webhook in the audit log', () => {
  const farmId = 98_030
  const hook = hookOn(farmId, undefined, 'Audited', 'ana@farm.test')
  rotateHoldingWebhookSecret(farmId, hook.id, 'ben@farm.test')
  resumeHoldingWebhook(farmId, hook.id, 'ana@farm.test')
  deleteHoldingWebhook(farmId, hook.id, 'user:7')
  expect(listHoldingAudit(farmId, 10).map(entry => [entry.action, entry.actor]).reverse()).toEqual([
    ['webhook.created', 'ana@farm.test'],
    ['webhook.secret_rotated', 'ben@farm.test'],
    ['webhook.resumed', 'ana@farm.test'],
    ['webhook.deleted', 'user:7'],
  ])
})

it('refuses to register for an event that is never sent', () => {
  expect(registerHoldingWebhook({ farmId: 98_031, label: 'X', url: 'https://x.example.de/hook', events: ['prescription.ready'] })).toMatchObject({ ok: false, error: 'Unknown webhook event: prescription.ready.' })
})

it('signs for the control room with a key of its own per holding', () => {
  expect(controlRoomSigningSecret(1)).toMatch(/^whsec_[a-f0-9]{48}$/)
  expect(controlRoomSigningSecret(1)).toBe(controlRoomSigningSecret(1))
  expect(controlRoomSigningSecret(1)).not.toBe(controlRoomSigningSecret(2))
  const signed = buildSignedHoldingWebhook({ url: 'https://nsl.example.de/a', secret: controlRoomSigningSecret(1) }, 'incident.escalated', { id: 1 }, T0)
  const stamp = signed.headers['X-OpenFarming-Timestamp']
  expect(signed.headers['X-OpenFarming-Signature']).toContain(createHmac('sha256', controlRoomSigningSecret(1)).update(`${stamp}.${signed.body}`).digest('hex'))
})

describe('alert routing', () => {
  it('reads quiet hours on the holding\'s clock, across midnight and through a clock change', () => {
    const night = { quietHoursStart: '22:00', quietHoursEnd: '06:00' }
    // Berlin is two hours ahead of UTC in July and one in January.
    expect(quietHoursEnd(night, new Date('2026-07-01T19:59:00Z'))).toBeNull()
    expect(quietHoursEnd(night, new Date('2026-07-01T20:00:00Z'))?.toISOString()).toBe('2026-07-02T04:00:00.000Z')
    expect(quietHoursEnd(night, new Date('2026-07-02T03:59:00Z'))?.toISOString()).toBe('2026-07-02T04:00:00.000Z')
    expect(quietHoursEnd(night, new Date('2026-07-02T04:00:00Z'))).toBeNull()
    expect(quietHoursEnd(night, new Date('2026-01-10T21:30:00Z'))?.toISOString()).toBe('2026-01-11T05:00:00.000Z')
    expect(quietHoursEnd(night, new Date('2026-03-28T22:00:00Z'))?.toISOString()).toBe('2026-03-29T04:00:00.000Z')
    expect(quietHoursEnd({ quietHoursStart: '12:00', quietHoursEnd: '13:00' }, new Date('2026-07-01T10:30:00Z'))?.toISOString()).toBe('2026-07-01T11:00:00.000Z')
    expect(quietHoursEnd({ quietHoursStart: '06:00', quietHoursEnd: '06:00' }, new Date('2026-07-02T04:00:00Z'))).toBeNull()
  })

  it('keeps a phone number saved as the deputy, but never as an address to alert', () => {
    opsKvSet('webhooks:routing', '98040', { farmId: 98_040, quietHoursStart: '21:00', quietHoursEnd: '05:00', deputyPhoneOrEmail: '+49 170 1234567', escalateAfterMinutes: 9 }, null)
    expect(getAlertRoutingRule(98_040)).toEqual({ farmId: 98_040, quietHoursStart: '21:00', quietHoursEnd: '05:00', deputyEmail: '', deputyPhone: '+49 170 1234567', escalateAfterMinutes: 9, locale: null })
    opsKvSet('webhooks:routing', '98041', { farmId: 98_041, deputyPhoneOrEmail: 'dep@farm.test' }, null)
    expect(getAlertRoutingRule(98_041)).toMatchObject({ deputyEmail: 'dep@farm.test', deputyPhone: '', escalateAfterMinutes: 5 })
  })
})
