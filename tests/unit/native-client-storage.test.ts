import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'
import agentHandler from '../../app/Desktop/NativeAgent'
import {
  enqueueOfflineMutation,
  flushOfflineMutations,
  HttpRejectionError,
  loadProfiles,
  pendingOfflineMutationCount,
  queueHerdingAbort,
  removeProfile,
  saveFarmProfile,
  startOfflineRetry,
  syncLocalFarmProjects,
} from '../../resources/native/openfarm-client'

const PROFILES = 'openfarm.native.profiles.v1'
const TOKEN = 'openfarm.native.token.v1.'
const g = globalThis as Record<string, any>
const realFetch = globalThis.fetch

let plain: Map<string, string>
let keychain: Map<string, string>
let keychainWorks: boolean
let alerts: string[]
let requests: { url: string, headers: Headers }[]
let answer: (url: string) => Response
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
    requests.push({ url: String(url), headers: new Headers(init?.headers) })
    return answer(String(url))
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
      expect((await post('/__desktop/local-projects/save', { url: 'https://openfarm.ing', name: 'C', token: 'new-secret' })).status).toBe(200)
      expect(readFileSync(file, 'utf8')).not.toContain('new-secret')
      expect((await post('/__desktop/local-projects/forget-tokens', {})).status).toBe(200)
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
    expect(await message).toBe('Signed out and removed from this device.')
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
    expect(queueHerdingAbort(profile, 8, new HttpRejectionError(409, 'It has already landed.'))).toBe('Move #8 was not aborted. It has already landed.')
    expect(queueHerdingAbort(profile, 9, new HttpRejectionError(503, 'busy'))).toContain('keeps retrying')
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
    expect(alerts).toEqual([expect.stringContaining('Sign in again')])
    expect(pendingOfflineMutationCount(profile)).toBe(1)

    alerts = []
    answer = () => Response.json({ message: 'This move is already complete.' }, { status: 409 })
    expect((await flushOfflineMutations(profile)).dropped).toBe(1)
    expect(alerts).toEqual(['The queued abort of move #7 was not accepted: This move is already complete. Check the flight now.'])

    alerts = []
    queueHerdingAbort(profile, 8, offline)
    alerts = []
    answer = () => Response.json({ data: {} })
    await flushOfflineMutations(profile)
    expect(alerts).toEqual(['The queued abort of move #8 has now reached the server.'])
    expect(pendingOfflineMutationCount(profile)).toBe(0)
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
