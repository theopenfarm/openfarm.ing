import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'
import agentHandler from '../../app/Desktop/NativeAgent'
import {
  activeProfile,
  answerSecondFactor,
  chooseHolding,
  enqueueOfflineMutation,
  fetchFarmDashboard,
  flushOfflineMutations,
  HttpRejectionError,
  loadProfiles,
  needsHoldingChoice,
  pendingOfflineMutationCount,
  queueHerdingAbort,
  removeProfile,
  runHerdingAction,
  saveFarmProfile,
  signInToOpenFarming,
  startOfflineRetry,
  syncLocalFarmProjects,
  triggerFleetEmergencyHaltDetailed,
  updateDetectionStatus,
} from '../../resources/native/openfarm-client'

const PROFILES = 'openfarm.native.profiles.v1'
const TOKEN = 'openfarm.native.token.v1.'
const g = globalThis as Record<string, any>
const realFetch = globalThis.fetch

let plain: Map<string, string>
let keychain: Map<string, string>
let keychainWorks: boolean
let alerts: string[]
let requests: { url: string, headers: Headers, body: any }[]
let answer: (url: string, headers: Headers) => Response
let networkChanged: ((status: { isConnected: boolean }) => void) | null

/** The parts of the native host this client uses: plain storage, the keychain, alerts and the network. */
function installHost(): void {
  g.craft = {
    storage: {
      getSync: (key: string) => plain.get(key) ?? null,
      setSync: (key: string, value: string) => plain.set(key, value),
    },
    secureStorage: {
      getSync: (key: string) => keychain.get(key) ?? null,
      set: async (key: string, value: string) => {
        if (!keychainWorks)
          throw new Error('Secure storage could not be written')
        keychain.set(key, value)
      },
      remove: async (key: string) => keychain.delete(key),
    },
    dialog: { alert: async ({ message }: { message: string }) => void alerts.push(message) },
    network: {
      onChange: (callback: typeof networkChanged) => {
        networkChanged = callback
        return () => { networkChanged = null }
      },
    },
  }
}

const settle = () => Bun.sleep(5)

beforeEach(() => {
  plain = new Map()
  keychain = new Map()
  keychainWorks = true
  alerts = []
  requests = []
  networkChanged = null
  answer = () => Response.json({ ok: true })
  installHost()
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    const headers = new Headers(init?.headers)
    requests.push({ url: String(url), headers, body: init?.body ? JSON.parse(String(init.body)) : null })
    return answer(String(url), headers)
  }) as unknown as typeof fetch
})

afterEach(() => {
  globalThis.fetch = realFetch
  delete g.craft
  delete g.__stxNativeBridge
})

describe('native token storage', () => {
  it('keeps a new token in the keychain and never in plain storage', async () => {
    const writes: string[] = []
    g.craft.storage.setSync = (key: string, value: string) => {
      writes.push(value)
      plain.set(key, value)
    }
    const saved = saveFarmProfile({ url: 'https://openfarm.ing', token: 'secret-1', name: 'North' })
    expect(loadProfiles().profiles.find(p => p.id === saved.id)?.token).toBe('secret-1')
    await settle()
    expect(keychain.get(TOKEN + saved.id)).toBe('secret-1')
    expect(writes.join()).not.toContain('secret-1')
    expect(loadProfiles().profiles.find(p => p.id === saved.id)?.token).toBe('secret-1')
  })

  it('moves a token an earlier version stored in plain text', async () => {
    plain.set(PROFILES, JSON.stringify({ activeId: 'a', profiles: [{ id: 'a', name: 'A', url: 'https://openfarm.ing', token: 'old-secret', source: 'saved' }] }))
    expect(loadProfiles().profiles[0]?.token).toBe('old-secret')
    await settle()
    expect(keychain.get(`${TOKEN}a`)).toBe('old-secret')
    expect(plain.get(PROFILES)).not.toContain('old-secret')
    expect(loadProfiles().profiles[0]?.token).toBe('old-secret')
  })

  it('keeps the sign-in when the keychain cannot be written', async () => {
    keychainWorks = false
    keychain.set(`${TOKEN}openfarming:openfarm.ing:north`, 'stale')
    const saved = saveFarmProfile({ url: 'https://openfarm.ing', token: 'secret-2', name: 'North' })
    await settle()
    expect(loadProfiles().profiles.find(p => p.id === saved.id)?.token).toBe('secret-2')
  })

  it('clears the desktop agent\'s copy once the app holds the token', async () => {
    g.__stxNativeBridge = { appURL: 'http://127.0.0.1:47911' }
    answer = url => url.startsWith('/__desktop/')
      ? Response.json({ profiles: [{ id: 'b', name: 'B', url: 'https://openfarm.ing', token: 'agent-secret', source: 'saved' }], activeProfileId: 'b' })
      : Response.json({ ok: true })
    await syncLocalFarmProjects()
    await settle()
    expect(keychain.get(`${TOKEN}b`)).toBe('agent-secret')
    expect(plain.get(PROFILES)).not.toContain('agent-secret')
    expect(requests.map(r => r.url)).toContain('/__desktop/local-projects/forget-tokens')
  })

  it('keeps no saved token in the desktop agent\'s file', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'openfarm-agent-'))
    const before = process.env.STACKS_DESKTOP_DATA_DIR
    process.env.STACKS_DESKTOP_DATA_DIR = dir
    const file = join(dir, 'desktop-profiles.json')
    const post = (path: string, body: unknown) => agentHandler(new Request(`http://127.0.0.1:47911${path}`, {
      method: 'POST',
      headers: { 'host': '127.0.0.1:47911', 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }))
    try {
      writeFileSync(file, JSON.stringify({ activeId: 'b', profiles: [{ id: 'b', name: 'B', url: 'https://openfarm.ing', token: 'old-secret' }] }))
      expect((await post('/__desktop/local-projects/save', { url: 'https://openfarm.ing', name: 'C', token: 'new-secret' }))?.status).toBe(200)
      expect(readFileSync(file, 'utf8')).not.toContain('new-secret')
      expect((await post('/__desktop/local-projects/forget-tokens', {}))?.status).toBe(200)
      const kept = JSON.parse(readFileSync(file, 'utf8'))
      expect(JSON.stringify(kept)).not.toContain('secret')
      expect(kept.profiles.map((p: { name: string }) => p.name)).toEqual(['B', 'C'])
    }
    finally {
      if (before === undefined)
        delete process.env.STACKS_DESKTOP_DATA_DIR
      else
        process.env.STACKS_DESKTOP_DATA_DIR = before
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('ends the session on the server when a holding is removed', async () => {
    const saved = saveFarmProfile({ url: 'https://openfarm.ing', token: 'secret-3', name: 'North' })
    await settle()
    const message = removeProfile(saved.id)
    expect(loadProfiles().profiles.some(p => p.id === saved.id)).toBe(false)
    expect(await message).toBe('You are signed out on this device.')
    expect(keychain.size).toBe(0)
    const signOut = requests.find(r => r.url === 'https://openfarm.ing/api/auth/sign-out')
    expect(signOut?.headers.get('authorization')).toBe('Bearer secret-3')
  })

  it('says so when the server did not end the session, and leaves an API key alone', async () => {
    answer = () => { throw new Error('offline') }
    const session = saveFarmProfile({ url: 'https://openfarm.ing', token: 'secret-4', name: 'North' })
    expect(await removeProfile(session.id)).toContain('did not confirm that the session ended')

    requests = []
    const key = saveFarmProfile({ url: 'https://openfarm.ing', token: 'of_live_abc_def', name: 'Key' })
    expect(await removeProfile(key.id)).toContain('API key itself still works')
    expect(requests).toEqual([])
  })
})

describe('signing in', () => {
  it('sends the password only to the address that was typed, and to none it cannot read', async () => {
    for (const address of ['openfarm ing', 'https://me:pw@farm.example', 'ftp://farm.example', 'me@farm.example'])
      await expect(signInToOpenFarming(address, 'me@example.test', 'pw')).rejects.toThrow(/server address/)
    expect(() => saveFarmProfile({ url: 'ftp://farm.example', token: 't' })).toThrow(/server address/)
    expect(requests).toEqual([])

    answer = () => Response.json({ token: 'x' })
    await signInToOpenFarming('http://farm.example/login', 'me@example.test', 'pw')
    expect(requests.map(r => r.url)).toEqual(['https://farm.example/api/auth/sign-in'])
  })

  it('asks for the second factor and finishes the sign-in with it', async () => {
    answer = url => url.endsWith('/sign-in')
      ? Response.json({ requires_two_factor: true, challenge_token: 'c1' })
      : Response.json({ ok: true, token: 'after-code', refresh_token: 'r1' })
    const first = await signInToOpenFarming('farm.example', 'Me@Example.test', 'pw')
    if (!('challenge' in first))
      throw new Error('expected a challenge')
    expect(activeProfile().token).toBe('')

    const done = await answerSecondFactor(first.challenge, ' 123456 ')
    await settle()
    expect(requests.at(-1)).toMatchObject({ url: 'https://farm.example/api/auth/two-factor', body: { challenge_token: 'c1', code: '123456' } })
    expect([done.profile.url, activeProfile().token]).toEqual(['https://farm.example', 'after-code'])
    expect(keychain.get(`openfarm.native.refresh.v1.${done.profile.id}`)).toBe('r1')

    answer = () => Response.json({ message: 'Invalid 2FA verification code.' }, { status: 401 })
    await expect(answerSecondFactor(first.challenge, '000000')).rejects.toThrow('Invalid 2FA')
  })

  it('renews a token that ran out once for all requests, and stores no secret in plain text', async () => {
    const profile = saveFarmProfile({ url: 'https://openfarm.ing', token: 'old', refreshToken: 'r1', name: 'North' })
    await settle()
    answer = (url, headers) => {
      if (url.endsWith('/api/auth/refresh'))
        return Response.json({ token: 'new', refresh_token: 'r2' })
      return headers.get('authorization') === 'Bearer new' ? Response.json({ ok: true, mode: 'live' }) : new Response(null, { status: 401 })
    }
    await Promise.all([fetchFarmDashboard(profile), updateDetectionStatus(profile, 9, 'treated')])
    await settle()
    expect(requests.filter(r => r.url.endsWith('/refresh')).map(r => r.body)).toEqual([{ refresh_token: 'r1' }])
    expect([keychain.get(TOKEN + profile.id), keychain.get(`openfarm.native.refresh.v1.${profile.id}`)]).toEqual(['new', 'r2'])
    expect([...plain.values()].join()).not.toMatch(/old|new|r1|r2/)

    requests = []
    await fetchFarmDashboard(profile)
    expect(requests.map(r => r.headers.get('authorization'))).toEqual(['Bearer new'])
  })

  it('says a sign-in has ended instead of showing the sample farm', async () => {
    const profile = saveFarmProfile({ url: 'https://openfarm.ing', token: 'old', refreshToken: 'r1', name: 'North' })
    await settle()
    answer = () => new Response(null, { status: 401 })
    await expect(fetchFarmDashboard(profile)).rejects.toThrow('You are no longer signed in.')
    expect(keychain.has(`openfarm.native.refresh.v1.${profile.id}`)).toBe(false)
    // An older server answered a refused token with the demo farm.
    answer = () => Response.json({ ok: true, mode: 'demo', detections: [] })
    await expect(fetchFarmDashboard(profile)).rejects.toThrow('You are no longer signed in.')
  })
})

describe('sign-ins found in project folders', () => {
  it('forgets them, and their tokens, once the scan no longer finds them', async () => {
    const env = { id: 'p1', name: 'Local', url: 'https://farm.example', token: 'from-env', source: 'env', updatedAt: '' }
    let profiles: unknown[] = [env]
    g.__stxNativeBridge = { appURL: 'http://127.0.0.1:47911' }
    answer = url => url.startsWith('/__desktop/') ? Response.json({ profiles, activeProfileId: '', scanRoots: [], autoScan: profiles.length > 0 }) : Response.json({})
    const saved = saveFarmProfile({ url: 'https://openfarm.ing', token: 't', name: 'North' })
    await syncLocalFarmProjects()
    await settle()
    expect(keychain.get(`${TOKEN}p1`)).toBe('from-env')
    expect(plain.get(PROFILES)).not.toContain('from-env')

    // The agent always lists the default server.
    profiles = [{ id: 'default', name: 'Open Farming', url: 'https://openfarm.ing', token: '', source: 'default', updatedAt: '' }]
    const { store } = await syncLocalFarmProjects()
    await settle()
    expect(store.profiles.map(p => p.id).sort()).toEqual(['default', saved.id].sort())
    expect([keychain.has(`${TOKEN}p1`), keychain.get(TOKEN + saved.id)]).toEqual([false, 't'])

    // Turning the scan on again puts it in the keychain, not in plain storage.
    profiles = [env]
    await syncLocalFarmProjects()
    await settle()
    expect(keychain.get(`${TOKEN}p1`)).toBe('from-env')
    expect(plain.get(PROFILES)).not.toContain('from-env')
  })
})

describe('an account with several holdings', () => {
  const both = [{ id: 4, name: 'Hill' }, { id: 9, name: 'Valley' }]
  const signedIn = () => saveFarmProfile({ url: 'https://openfarm.ing', token: 't', name: 'North' })

  it('halts no holding until one is picked, and then only that one', async () => {
    const profile = signedIn()
    answer = url => Response.json(url.includes('/native/dashboard') ? { mode: 'live', farms: both } : { ok: true })
    const first = await triggerFleetEmergencyHaltDetailed(profile, 'fire')
    expect(first.ok).toBe(false)
    expect(first.message).toContain('NOT stopped')
    expect(requests.some(r => r.url.includes('/emergency/halt'))).toBe(false)
    expect(needsHoldingChoice(activeProfile())).toBe(true)

    chooseHolding(profile.id, 9)
    expect((await triggerFleetEmergencyHaltDetailed(activeProfile(), 'fire')).ok).toBe(true)
    expect(requests.at(-1)?.body).toEqual({ reason: 'fire', farm_id: 9 })
  })

  it('sends the holding with every write, live or queued', async () => {
    const profile = signedIn()
    answer = () => Response.json({ mode: 'live', farms: both, ok: true })
    await fetchFarmDashboard(profile)
    chooseHolding(profile.id, 9)
    const open = activeProfile()
    await fetchFarmDashboard(open)
    expect(requests.at(-1)?.url).toBe('https://openfarm.ing/api/native/dashboard?farm_id=9')
    await updateDetectionStatus(open, 3, 'treated')
    await runHerdingAction(open, 7, 'start', { aircraftSerial: 'OF-1' })
    expect(requests.slice(-2).map(r => r.body)).toEqual([{ intent: 'treated', farm_id: 9 }, { aircraft_serial: 'OF-1', farm_id: 9 }])

    queueHerdingAbort(open, 7, new Error('network'))
    // Another holding on screen must neither hide what waits nor redirect it.
    chooseHolding(profile.id, 4)
    expect(pendingOfflineMutationCount(activeProfile())).toBe(1)
    await flushOfflineMutations(activeProfile())
    expect(requests.at(-1)?.body).toEqual({ farm_id: 9 })
  })

  it('keeps the choice through a new sign-in, and drops a holding that was taken away', async () => {
    const profile = signedIn()
    answer = () => Response.json({ mode: 'live', farms: both })
    await fetchFarmDashboard(profile)
    chooseHolding(profile.id, 9)
    expect(signedIn().farmId).toBe(9)

    answer = url => url.includes('farm_id=9') ? new Response(null, { status: 403 }) : Response.json({ mode: 'live', farms: [both[0]] })
    await fetchFarmDashboard(activeProfile())
    expect(activeProfile().farmId).toBeUndefined()
    expect(activeProfile().farms).toEqual([both[0]!])
  })
})

describe('queued herding aborts', () => {
  const north = () => saveFarmProfile({ url: 'https://openfarm.ing', token: 't', name: 'North' })
  const offline = new Error('network')

  it('keeps every abort, however many wait', () => {
    const profile = north()
    for (let move = 1; move <= 80; move++)
      queueHerdingAbort(profile, move, offline)
    queueHerdingAbort(profile, 1, offline)
    expect(pendingOfflineMutationCount(profile)).toBe(80)
  })

  it('says the flight was not stopped, and does not queue what the server refused', () => {
    const profile = north()
    expect(queueHerdingAbort(profile, 7, offline)).toContain('NOT been stopped')
    expect(alerts).toHaveLength(1)
    expect(queueHerdingAbort(profile, 8, new HttpRejectionError(409, 'It has already landed.'))).toBe('The herd move (number 8) was NOT stopped. It has already landed.')
    expect(queueHerdingAbort(profile, 9, new HttpRejectionError(503, 'busy'))).toContain('keeps trying')
    expect(pendingOfflineMutationCount(profile)).toBe(2)
  })

  it('does not claim to retry an abort the device could not save', () => {
    const profile = north()
    g.craft.storage.setSync = () => { throw new Error('full') }
    expect(queueHerdingAbort(profile, 7, offline)).toContain('could not save it')
    expect(() => enqueueOfflineMutation('/api/herding/7/abort', {}, profile)).toThrow()
  })

  it('tells the farmer when a queued abort is refused, delivered or waiting for a sign-in', async () => {
    const profile = north()
    queueHerdingAbort(profile, 7, offline)
    alerts = []

    answer = () => new Response(null, { status: 401 })
    await flushOfflineMutations(profile)
    await flushOfflineMutations(profile)
    expect(alerts).toEqual([expect.stringContaining('sign in again')])
    expect(pendingOfflineMutationCount(profile)).toBe(1)

    alerts = []
    answer = () => Response.json({ message: 'This move is already complete.' }, { status: 409 })
    expect((await flushOfflineMutations(profile)).dropped).toBe(1)
    expect(alerts).toEqual(['Your order to stop herd move 7 was not accepted: This move is already complete. Check the drone now.'])
    // The server repeats a refusal for an hour under the same key, so each try had its own.
    const keys = requests.slice(-3).map(r => r.headers.get('idempotency-key'))
    expect(new Set(keys).size).toBe(3)

    alerts = []
    queueHerdingAbort(profile, 8, offline)
    alerts = []
    answer = () => Response.json({ data: {} })
    await flushOfflineMutations(profile)
    expect(alerts).toEqual(['Your order to stop herd move 8 has now been sent.'])
    expect(pendingOfflineMutationCount(profile)).toBe(0)
  })

  it('gets an abort through that lands just as the drive changes state', async () => {
    const profile = north()
    let calls = 0
    answer = () => ++calls % 2 ? Response.json({ message: 'Move state changed concurrently before abort.' }, { status: 409 }) : Response.json({ data: {} })
    await runHerdingAction(profile, 7, 'abort')
    expect(calls).toBe(2)
    queueHerdingAbort(profile, 7, offline)
    expect(await flushOfflineMutations(profile)).toMatchObject({ flushed: 1, dropped: 0, remaining: 0 })
  })

  it('retries on reconnect, for a holding that is not the open one', async () => {
    const profile = north()
    queueHerdingAbort(profile, 7, offline)
    saveFarmProfile({ url: 'https://openfarm.ing', token: 'u', name: 'South' })
    await settle()

    answer = () => { throw offline }
    let settled = 0
    const stop = startOfflineRetry(() => settled++)
    try {
      await settle()
      expect(pendingOfflineMutationCount(profile)).toBe(1)
      answer = () => Response.json({ data: {} })
      networkChanged!({ isConnected: false })
      await settle()
      expect(settled).toBe(0)
      networkChanged!({ isConnected: true })
      await settle()
      expect(settled).toBe(1)
      expect(pendingOfflineMutationCount(profile)).toBe(0)
      expect(requests.at(-1)?.headers.get('authorization')).toBe('Bearer t')
      expect(requests.at(-1)?.headers.get('idempotency-key')).toBeTruthy()
    }
    finally {
      stop()
    }
    expect(networkChanged).toBeNull()
  })

  it('retries on a timer where the host reports no network changes', async () => {
    delete g.craft.network
    const profile = north()
    const ticks: (() => void)[] = []
    const interval = spyOn(globalThis, 'setInterval').mockImplementation(((tick: () => void) => ticks.push(tick)) as never)
    try {
      startOfflineRetry()()
      queueHerdingAbort(profile, 7, offline)
      ticks[0]!()
      await settle()
      expect(pendingOfflineMutationCount(profile)).toBe(0)
    }
    finally {
      interval.mockRestore()
    }
  })
})
