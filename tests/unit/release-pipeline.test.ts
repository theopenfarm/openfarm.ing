import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { generateKeyPairSync, verify } from 'node:crypto'
import process from 'node:process'
import { appStoreAppExists } from '../../.github/scripts/check-app-store-app'
import { releaseBuildProblem, resolveLauncher } from '../../scripts/home-app-bundle'

describe('macOS release launcher', () => {
  const missing = async () => { throw new Error('HTTP 404') }

  it('never falls back to the thin launcher in a Developer ID build', async () => {
    let compiled = false
    const thin = () => {
      compiled = true
      return '/thin'
    }
    await expect(resolveLauncher('developer-id', missing, thin)).rejects.toThrow('A release needs the Home runtime, and it could not be resolved: HTTP 404')
    expect(compiled).toBe(false)
    expect(await resolveLauncher('development', missing, thin)).toEqual({ runtime: 'thin-bun', binary: '/thin' })
    expect(await resolveLauncher('developer-id', async () => '/home-app', thin)).toEqual({ runtime: 'home-app', binary: '/home-app' })
  })

  it('refuses to publish anything but a Developer ID build on the Home runtime', () => {
    expect(releaseBuildProblem({ distribution: 'developer-id', runtime: 'home-app' })).toBeNull()
    expect(releaseBuildProblem({ distribution: 'developer-id', runtime: 'thin-bun' })).toContain('thin-bun')
    expect(releaseBuildProblem({ distribution: 'development', runtime: 'home-app' })).toContain('development')
    expect(releaseBuildProblem({})).toContain('unrecorded')
  })
})

describe('App Store Connect check', () => {
  const pair = generateKeyPairSync('ec', { namedCurve: 'P-256' })
  const credentials = { keyId: 'KEY', issuerId: 'ISSUER', privateKey: pair.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString() }
  let answer: () => Response
  let signed: boolean
  let server: ReturnType<typeof Bun.serve>

  beforeAll(() => {
    server = Bun.serve({
      port: 0,
      fetch(request) {
        const [head, claims, signature] = request.headers.get('authorization')!.replace('Bearer ', '').split('.')
        signed = verify('SHA256', Buffer.from(`${head}.${claims}`), { key: pair.publicKey, dsaEncoding: 'ieee-p1363' }, Buffer.from(signature!, 'base64url'))
        return answer()
      },
    })
  })
  afterAll(() => server.stop(true))

  const exists = () => appStoreAppExists('ing.openfarm.app', credentials, server.url.origin)

  it('says whether the app record exists', async () => {
    answer = () => Response.json({ data: [{ attributes: { bundleId: 'ing.openfarm.app' } }] })
    expect(await exists()).toBe(true)
    expect(signed).toBe(true)
    // The API's filter matches a prefix, so another app can come back.
    answer = () => Response.json({ data: [{ attributes: { bundleId: 'ing.openfarm.app.e2e' } }] })
    expect(await exists()).toBe(false)
  })

  it('fails on a refused key, an outage or an unreadable answer, rather than reporting no app', async () => {
    answer = () => Response.json({ errors: [{ detail: 'Provide a properly signed token.' }] }, { status: 401 })
    await expect(exists()).rejects.toThrow('HTTP 401: Provide a properly signed token.')
    answer = () => new Response('Bad gateway', { status: 502 })
    await expect(exists()).rejects.toThrow('HTTP 502')
    answer = () => new Response('<html>', { status: 200 })
    await expect(exists()).rejects.toThrow('HTTP 200')
    await expect(appStoreAppExists('ing.openfarm.app', { ...credentials, privateKey: 'garbled' }, server.url.origin)).rejects.toThrow()
  })

  it('stops the release when the credentials are missing', () => {
    const run = Bun.spawnSync([process.execPath, '.github/scripts/check-app-store-app.ts', 'ing.openfarm.app'], { env: { PATH: process.env.PATH! }, stderr: 'pipe', timeout: 30_000 })
    expect(run.exitCode).toBe(1)
    expect(run.stderr.toString()).toContain('::error::')
  })
})
