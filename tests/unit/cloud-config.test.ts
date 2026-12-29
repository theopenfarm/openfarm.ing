import { describe, expect, it } from 'bun:test'
import { generateKeyPairSync } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { deployOnlyEnvOptions, partitionDeployOnlyEnv } from '@stacksjs/buddy/deploy-only-env'
import { purgeCloudflareDnsCache, resolveCloudflareDnsPurgeTarget } from '@stacksjs/cloud'
import { alertDestinations } from '@stacksjs/notifications'
import { acceptsTreeEvents, hasTreeCredentials, stripeReceiver } from '../../.github/scripts/deploy/stripe'
import { evaluateOpenFarmProdPosture } from '../../app/Support/security/feature-killswitch'
import cloudConfig, { tsCloud } from '../../config/cloud'
import notificationConfig from '../../config/notification'

function privatePem(): string {
  return generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' }).toString()
}

function publicPem(): string {
  return generateKeyPairSync('ed25519').publicKey.export({ type: 'spki', format: 'pem' }).toString()
}

describe('native Stacks Cloudflare deploy & cache purge config', () => {
  it('keeps checkout paused without secrets and rejects sandbox, partial or misdirected setups', () => {
    expect(hasTreeCredentials('', '')).toBe(false)
    expect(() => hasTreeCredentials('sk_test_fixture', 'whsec_fixture')).toThrow()
    expect(() => hasTreeCredentials('sk_live_fixture', '')).toThrow()
    expect(hasTreeCredentials('rk_live_fixture', 'whsec_fixture')).toBe(true)
    const endpoint = { url: stripeReceiver, livemode: true, status: 'enabled', enabled_events: ['*'] }
    expect(acceptsTreeEvents(endpoint)).toBe(true)
    expect(acceptsTreeEvents({ ...endpoint, enabled_events: ['checkout.session.completed'] })).toBe(false)
    expect(acceptsTreeEvents({ ...endpoint, status: 'disabled' })).toBe(false)
    expect(acceptsTreeEvents({ ...endpoint, livemode: false })).toBe(false)
    expect(acceptsTreeEvents({ ...endpoint, url: 'https://example.test' })).toBe(false)
  })

  it('deploys one environment, production, from main', () => {
    expect(Object.keys(tsCloud.environments ?? {})).toEqual(['production'])
    expect(tsCloud.environments?.production?.deployBranch).toBe('main')
  })

  // A tenant's prefix is dropped from the env the deploy ships, so it must not
  // match a key the app reads. Those are all in .env.example (docs-hygiene
  // checks that); release-only keys such as PANTRY_TOKEN being dropped is the point.
  it('names no tenant whose env prefix collides with a key the app reads', () => {
    const keys = [...readFileSync(resolve(process.cwd(), '.env.example'), 'utf8').matchAll(/^#? ?([A-Z][A-Z0-9_]+)=/gm)].map(match => match[1]!)
    const collisions = (cloudConfig.tenants ?? []).flatMap((slug) => {
      const prefix = `${slug.toUpperCase()}_`
      return keys.filter(key => key.startsWith(prefix)).map(key => `${slug}: ${key}`)
    })
    expect(collisions).toEqual([])
  })

  // The deploy's own split, over the key names (never the values) in the file
  // it ships. A release or mailbox key added later fails here until it is held back.
  it('keeps release signing keys and mailbox passwords off the server, and what the app reads on it', () => {
    const names = [...readFileSync(resolve(process.cwd(), '.env.production'), 'utf8').matchAll(/^([A-Z][A-Z0-9_]*)=/gm)].map(match => match[1]!)
    const { runtime, deployOnly } = partitionDeployOnlyEnv(Object.fromEntries(names.map(name => [name, 'x'])), deployOnlyEnvOptions(cloudConfig))

    const shipped = Object.keys(runtime)
    // The SMTP driver signs in as the from address, so its mailbox password stays.
    expect(shipped.filter(name => /CERTIFICATE|PROVISIONING|APP_STORE_CONNECT|^MAIL_PASSWORD_/.test(name))).toEqual(['MAIL_PASSWORD_HELLO'])
    expect(deployOnly).toEqual(expect.arrayContaining(['APP_STORE_CONNECT_PRIVATE_KEY', 'DEVELOPER_ID_CERTIFICATE_BASE64', 'MAIL_PASSWORD_CHRIS', 'CLOUDFLARE_API_TOKEN']))
    expect(shipped).toEqual(expect.arrayContaining(['APPLE_CLIENT_ID', 'APPLE_TEAM_ID', 'APPLE_KEY_ID', 'APPLE_PRIVATE_KEY', 'APPLE_REDIRECT_URL', 'GOOGLE_CLIENT_SECRET', 'OPENFARM_AUDIT_SIGNING_PRIVATE_KEY_PEM']))
  })

  // The framework mails a failed nightly backup or restore test to these
  // addresses, and with none configured only writes a log line.
  it('names who hears about a failed backup, and says when that is only the default address', () => {
    expect(alertDestinations(notificationConfig.alerts).email).toEqual([process.env.OPS_ALERT_EMAIL || 'hello@openfarm.ing'])
    const codes = (env: Record<string, string>) => evaluateOpenFarmProdPosture({ APP_ENV: 'production', ...env }).findings.filter(finding => finding.severity === 'warning').map(finding => finding.code)
    expect(codes({})).toContain('default_alert_recipient')
    expect(codes({ OPS_ALERT_EMAIL: 'ops@farm.test' })).not.toContain('default_alert_recipient')
  })

  it('prepares the shared database before starting one worker for both job queues', () => {
    const main = tsCloud.sites?.main
    const api = tsCloud.sites?.api
    expect(main?.queues).toEqual([{ connection: 'database', queue: 'emails,default' }])
    expect(api?.queues ?? []).toHaveLength(0)
    expect(main?.env?.DB_DATABASE_PATH).toBe('/var/lib/openfarming/stacks.sqlite')
    expect(api?.env?.DB_DATABASE_PATH).toBe(main?.env?.DB_DATABASE_PATH)
    // Each service stores ahead, in its own release, what it will read there.
    expect(api?.preStart?.some(command => command.endsWith(`herding:precompute --robustness --dir ${api.env?.OPENFARM_HERDING_RUNS_DIR}`))).toBe(true)
    expect(main?.preStart?.some(command => command.endsWith(`herding:precompute --dir ${main.env?.OPENFARM_HERDING_RUNS_DIR}`))).toBe(true)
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

  it('builds everything that can fail before it snapshots, verifies the snapshot, then changes the database', () => {
    const commands = tsCloud.sites?.main?.preStart ?? []
    const at = (pattern: RegExp) => {
      const index = commands.findIndex(command => pattern.test(command))
      expect(index, String(pattern)).toBeGreaterThanOrEqual(0)
      return index
    }
    const snapshot = at(/pre-deploy-\$\(date/)
    expect(at(/check-backup-space/)).toBeLessThan(snapshot)
    const verify = at(/db:verify-snapshot/)
    const migrate = at(/ migrate$/)
    const catalog = at(/ catalog:sync$/)
    for (const fallible of [/ProductionServer\.ts/, /ProductionApiServer\.ts/, /herding:precompute/])
      expect(at(fallible)).toBeLessThan(snapshot)
    expect(snapshot).toBeLessThan(verify)
    expect(commands[snapshot]).toContain('(umask 077 && sqlite3 ')
    expect(verify).toBeLessThan(migrate)
    // It opens the operational store, which may write to it.
    expect(at(/ops:readiness/)).toBeGreaterThan(verify)
    expect(at(/ops:readiness/)).toBeLessThan(migrate)
    expect(migrate).toBeLessThan(catalog)
    expect(catalog).toBeLessThan(at(/ demo:fill$/))
    expect(commands.slice(migrate).some(command => /\bbuild\b|herding:precompute/.test(command))).toBe(false)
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
      // Real keys: the gate parses each one the way the app will.
      OPENFARM_FIRMWARE_TRUSTED_PUBKEY_PEM: publicPem(),
      OPENFARM_AUDIT_SIGNING_PRIVATE_KEY_PEM: privatePem(),
      OPENFARM_ENTITLEMENT_PRIVATE_KEY_PEM: privatePem(),
      // Stored on one line with escaped breaks, as a one-line env value carries a PEM.
      OPENFARM_ISOXML_SIGNING_PRIVATE_KEY_PEM: privatePem().replace(/\n/g, '\\n'),
      OPENFARM_ISLAND_SIGNING_PRIVATE_KEY_PEM: privatePem(),
      SLSA_SIGNING_PRIVATE_KEY_PEM: privatePem(),
      DB_BACKUP_DESTINATION: 's3://test-backups/db',
      DB_BACKUP_KEY: 'test-backup-key',
      OPS_ALERT_EMAIL: 'ops@farm.test',
      SECURITY_EDGE_WEBHOOK_SECRET: 's'.repeat(48),
      METRICS_SCRAPE_TOKEN: 'm'.repeat(64),
      HOLDING_MTLS_CA_CERT_PEM: 'set, and read only by the endpoint that needs it',
    }
    const gate = (env: Record<string, string>) => Bun.spawnSync(['bun', 'cloud/check-production-posture.ts'], { env, stdout: 'pipe', stderr: 'pipe', timeout: 30_000 })

    const refused = gate({ ...complete, APP_KEY: 'short' })
    expect(refused.exitCode).toBe(1)
    expect(refused.stderr.toString()).toContain('short_app_key')

    const garbled = gate({ ...complete, OPENFARM_AUDIT_SIGNING_PRIVATE_KEY_PEM: 'not-a-key' })
    expect(garbled.exitCode).toBe(1)
    expect(garbled.stderr.toString()).toContain('invalid_audit_signing_key')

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
