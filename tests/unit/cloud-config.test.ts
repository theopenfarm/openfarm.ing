import { describe, expect, it } from 'bun:test'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { purgeCloudflareDnsCache, resolveCloudflareDnsPurgeTarget } from '@stacksjs/cloud'
import { tsCloud } from '../../config/cloud'

describe('native Stacks Cloudflare deploy & cache purge config', () => {
  it('declares Cloudflare as the authoritative DNS provider with Porkbun registrar and strict TLS', () => {
    expect(tsCloud.infrastructure?.dns?.provider).toBe('cloudflare')
    expect(tsCloud.infrastructure?.dns?.domain).toBe('openfarm.ing')
    expect(tsCloud.infrastructure?.dns?.registrar?.provider).toBe('porkbun')
    expect(tsCloud.infrastructure?.dns?.registrar?.proxied).toEqual(['openfarm.ing', 'www.openfarm.ing'])
    expect(tsCloud.infrastructure?.dns?.zone?.ssl).toBe('strict')
  })

  it('resolves an automatic Cloudflare edge cache purge target on deploy', async () => {
    const resolved = resolveCloudflareDnsPurgeTarget(tsCloud, {
      CLOUDFLARE_API_TOKEN: 'test-token',
    })

    expect(resolved.error).toBeNull()
    expect(resolved.target).toEqual({
      zone: 'openfarm.ing',
      hosts: ['openfarm.ing', 'www.openfarm.ing'],
      apiToken: 'test-token',
      zoneId: undefined,
      accountId: undefined,
    })

    const calls: Array<{ zone: string, body: unknown }> = []
    const result = await purgeCloudflareDnsCache(tsCloud, {
      env: { CLOUDFLARE_API_TOKEN: 'test-token' },
      createClient: () => ({
        async purgeCache(zone: string, body?: unknown) {
          calls.push({ zone, body })
          return true
        },
      }),
    })

    expect(result.purged).toBe(true)
    expect(result.zone).toBe('openfarm.ing')
    expect(calls).toEqual([{ zone: 'openfarm.ing', body: { purgeEverything: true } }])
  })

  it('stores Cloudflare credentials encrypted in .env.production decrypted via DOTENV_PRIVATE_KEY_PRODUCTION', () => {
    const prodEnv = readFileSync(resolve(process.cwd(), '.env.production'), 'utf8')
    expect(prodEnv).toMatch(/^DOTENV_PUBLIC_KEY_PRODUCTION="x25519-public:/m)
    expect(prodEnv).toMatch(/^CLOUDFLARE_API_TOKEN="encrypted:v2:/m)
    expect(prodEnv).toMatch(/^CLOUDFLARE_ACCOUNT_ID="encrypted:v2:/m)

    const workflow = readFileSync(resolve(process.cwd(), '.github/workflows/ci.yml'), 'utf8')
    expect(workflow).toContain('DOTENV_PRIVATE_KEY_PRODUCTION: ${{ secrets.DOTENV_PRIVATE_KEY_PRODUCTION }}')
    expect(workflow).not.toContain('secrets.CLOUDFLARE_API_TOKEN')
  })
})
