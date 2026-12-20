import { describe, expect, it } from 'bun:test'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { purgeCloudflareDnsCache, resolveCloudflareDnsPurgeTarget } from '@stacksjs/cloud'
import { tsCloud } from '../../config/cloud'

describe('native Stacks Cloudflare deploy & cache purge config', () => {
  it('prepares the shared database before starting one worker for both job queues', () => {
    const main = tsCloud.sites?.main
    const api = tsCloud.sites?.api
    expect(main?.queues).toEqual([{ connection: 'database', queue: 'emails,default' }])
    expect(api?.queues ?? []).toHaveLength(0)
    expect(main?.env?.DB_DATABASE_PATH).toBe('/var/lib/openfarming/stacks.sqlite')
    expect(api?.env?.DB_DATABASE_PATH).toBe(main?.env?.DB_DATABASE_PATH)
    const commands = main?.preStart ?? []
    const migrate = commands.findIndex(command => command.endsWith(' migrate'))
    expect(migrate).toBeGreaterThanOrEqual(0)
    expect(commands.findIndex(command => command.endsWith(' queue:table'))).toBeGreaterThan(migrate)
  })

  it('checks the production posture before a release touches the database', () => {
    for (const site of [tsCloud.sites?.main, tsCloud.sites?.api]) {
      const commands = site?.preStart ?? []
      const posture = commands.findIndex(command => command.endsWith(' cloud/check-production-posture.ts'))
      expect(posture).toBeGreaterThanOrEqual(0)
      const firstWrite = commands.findIndex(command => /\b(?:migrate|catalog:sync|build)\b/.test(command))
      expect(posture).toBeLessThan(firstWrite)
    }
  })

  it('refuses a release with a short APP_KEY and passes a complete one', () => {
    const complete: Record<string, string> = {
      PATH: process.env.PATH ?? '',
      HOME: process.env.HOME ?? '',
      APP_ENV: 'production',
      NODE_ENV: 'production',
      APP_KEY: 'k'.repeat(48),
      // Set explicitly: the env preload would otherwise fill them from a local .env.
      APP_DEBUG: 'false',
      DEBUG: 'false',
      OPENFARM_FIRMWARE_TRUSTED_PUBKEY_PEM: 'test-firmware-key',
      OPENFARM_AUDIT_SIGNING_PRIVATE_KEY_PEM: 'test-audit-key',
      OPENFARM_ENTITLEMENT_PRIVATE_KEY_PEM: 'test-entitlement-key',
      OPENFARM_ISOXML_SIGNING_PRIVATE_KEY_PEM: 'test-isoxml-key',
    }
    const gate = (env: Record<string, string>) => Bun.spawnSync(['bun', 'cloud/check-production-posture.ts'], { env, stdout: 'pipe', stderr: 'pipe', timeout: 30_000 })

    const refused = gate({ ...complete, APP_KEY: 'short' })
    expect(refused.exitCode).toBe(1)
    expect(refused.stderr.toString()).toContain('short_app_key')

    const passed = gate(complete)
    expect(passed.stderr.toString()).not.toContain('[posture:')
    expect(passed.exitCode).toBe(0)
    expect(passed.stdout.toString()).toContain('"oracle":"production-posture"')
  })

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
