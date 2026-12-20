/**
 * bun .github/scripts/boot-smoke.ts
 *
 * Cold-boots the production bundles the way a deploy does and smoke-tests
 * them, so a dependency bump that stops the site from starting fails CI
 * instead of taking it down. Against a throwaway SQLite file it runs migrate
 * and catalog:sync, starts the API process (api.js) and the site (serve.js,
 * which proxies /api to it) with production posture, waits up to 30 s for
 * both to listen, then runs smoke.ts against the site.
 *
 * The posture check needs signing keys and an APP_KEY; throwaway ones are
 * generated here and never leave this process. Each server runs in its own
 * process group, which is killed however the check ends.
 */
import { generateKeyPairSync, randomBytes } from 'node:crypto'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'
import { smoke } from './smoke'

const BUNDLES = { api: 'storage/framework/runtime/production/api.js', site: 'storage/framework/runtime/production/serve.js' }
const LISTEN_DEADLINE_MS = 30_000

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer()
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      server.close(() => typeof address === 'object' && address ? resolve(address.port) : reject(new Error('no port')))
    })
  })
}

function pem(kind: 'ed25519' | 'ec'): { publicKey: string, privateKey: string } {
  const pair = kind === 'ec'
    ? generateKeyPairSync('ec', { namedCurve: 'P-256' })
    : generateKeyPairSync('ed25519')
  return {
    publicKey: pair.publicKey.export({ type: 'spki', format: 'pem' }).toString(),
    privateKey: pair.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
  }
}

for (const bundle of Object.values(BUNDLES)) {
  if (!existsSync(bundle)) {
    console.error(`${bundle} is missing; build it first, as the preStart steps in config/cloud.ts do.`)
    process.exit(2)
  }
}

const directory = mkdtempSync(join(tmpdir(), 'open-farming-boot-'))
const port = await freePort()
const apiPort = await freePort()
const firmware = pem('ed25519')
const env: Record<string, string> = {
  PATH: process.env.PATH ?? '',
  HOME: process.env.HOME ?? directory,
  APP_ENV: 'production',
  NODE_ENV: 'production',
  APP_URL: `http://127.0.0.1:${port}`,
  APP_KEY: randomBytes(32).toString('hex'),
  HOST: '127.0.0.1',
  PORT_API: String(apiPort),
  DB_CONNECTION: 'sqlite',
  DB_DATABASE_PATH: join(directory, 'stacks.sqlite'),
  APP_DEBUG: 'false',
  DEBUG: 'false',
  QUEUE_DRIVER: 'sync',
  OPENFARM_FIRMWARE_TRUSTED_PUBKEY_PEM: firmware.publicKey,
  OPENFARM_AUDIT_SIGNING_PRIVATE_KEY_PEM: pem('ed25519').privateKey,
  OPENFARM_ENTITLEMENT_PRIVATE_KEY_PEM: pem('ed25519').privateKey,
}

function run(label: string, args: string[]): void {
  const result = Bun.spawnSync([process.execPath, '--no-env-file', ...args], { env, stdout: 'pipe', stderr: 'pipe', timeout: 120_000 })
  if (result.exitCode !== 0) {
    console.error(`${label} failed (exit ${result.exitCode}):\n${(result.stdout.toString() + result.stderr.toString()).slice(-3000)}`)
    process.exit(1)
  }
  console.log(`ok   ${label}`)
}

const servers: ReturnType<typeof Bun.spawn>[] = []
let output = ''
let exitCode = 1

function start(name: keyof typeof BUNDLES, listenPort: number): ReturnType<typeof Bun.spawn> {
  const server = Bun.spawn([process.execPath, '--no-env-file', BUNDLES[name]], { env: { ...env, PORT: String(listenPort) }, stdout: 'pipe', stderr: 'pipe', detached: true })
  servers.push(server)
  for (const stream of [server.stdout, server.stderr]) {
    void (async () => {
      for await (const chunk of stream as ReadableStream<Uint8Array>)
        output = (output + `[${name}] ${new TextDecoder().decode(chunk)}`).slice(-20_000)
    })()
  }
  return server
}

async function listening(name: string, server: ReturnType<typeof Bun.spawn>, listenPort: number, started: number): Promise<void> {
  while (Date.now() - started < LISTEN_DEADLINE_MS) {
    if (server.exitCode !== null)
      throw new Error(`${name} exited with code ${server.exitCode} before listening`)
    try {
      await fetch(`http://127.0.0.1:${listenPort}/`, { signal: AbortSignal.timeout(1_000) })
      return
    }
    catch {
      await Bun.sleep(250)
    }
  }
  throw new Error(`${name} did not listen within ${LISTEN_DEADLINE_MS / 1000} s`)
}
try {
  run('migrate', ['node_modules/@stacksjs/buddy/dist/cli.js', 'migrate'])
  run('catalog:sync', ['node_modules/@stacksjs/buddy/dist/cli.js', 'catalog:sync'])

  const started = Date.now()
  const api = start('api', apiPort)
  const site = start('site', port)
  await Promise.all([listening('the API process', api, apiPort, started), listening('the site', site, port, started)])
  console.log(`ok   both processes listening after ${((Date.now() - started) / 1000).toFixed(1)} s`)

  const results = await smoke(`http://127.0.0.1:${port}`)
  for (const result of results)
    console.log(`${result.ok ? 'ok  ' : 'FAIL'} ${result.path}: ${result.detail}`)
  exitCode = results.every(result => result.ok) ? 0 : 1
}
catch (error) {
  console.error(`FAIL boot: ${error instanceof Error ? error.message : String(error)}`)
}
finally {
  for (const server of servers) {
    try {
      process.kill(-server.pid, 'SIGKILL')
    }
    catch {
      // Already gone: the group exited on its own.
    }
  }
  if (exitCode !== 0 && output)
    console.error(`--- server output (tail) ---\n${output.slice(-4000)}`)
  rmSync(directory, { recursive: true, force: true })
}
process.exit(exitCode)
