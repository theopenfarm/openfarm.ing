/**
 * bun .github/scripts/boot-smoke.ts
 *
 * Cold-boots the production bundles the way a deploy does and smoke-tests
 * them, so a dependency bump that stops the site from starting fails CI
 * instead of taking it down. It runs the release steps of `main`'s preStart
 * in config/cloud.ts that need no live server: the production posture check,
 * site:discovery, herding:precompute into a runs directory the servers are
 * then pointed at, and, against a throwaway SQLite file, migrate, queue:table
 * and catalog:sync. Then it starts the API process (api.js) and the site
 * (serve.js, which proxies /api to it) with the production environment, waits
 * up to 30 s for both to listen, and runs smoke.ts against the site, plus the
 * herding playground, which reads the stored runs. Then it signs in as an
 * account seeded into that file and opens its dashboard.
 *
 * Once both listen, the scheduler and the queue worker start beside them,
 * from the same files as their systemd units (`scheduler` and `queues` in
 * config/cloud.ts). The scheduler has to load app/Scheduler.ts, the worker has
 * to finish a job on each queue, and both have to be running still when
 * everything else has passed.
 *
 * The posture check needs signing keys and an APP_KEY; throwaway ones are
 * generated here and never leave this machine. Mail goes to the in-memory
 * capture driver, so nothing is sent. Each process runs in its own process
 * group, which is killed however the check ends.
 */
import { generateKeyPairSync, randomBytes } from 'node:crypto'
import { Database } from 'bun:sqlite'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'
import { tsCloud } from '../../config/cloud'
import { smoke } from './smoke'

const BUNDLES = { api: 'storage/framework/runtime/production/api.js', site: 'storage/framework/runtime/production/serve.js' }
/** What ts-cloud's systemd units for the scheduler and the queue worker run. */
const DAEMONS = {
  scheduler: ['node_modules/@stacksjs/ts-cloud/dist/bin/stacks-scheduler.js'],
  worker: ['node_modules/@stacksjs/ts-cloud/dist/bin/stacks-queue-worker.js', `--queue=${tsCloud.sites!.main!.queues![0]!.queue}`, '--sleep=1', '--tries=3', '--timeout=60'],
}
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
  APP_NAME: 'Open Farming',
  QUEUE_DRIVER: 'database',
  MAIL_MAILER: 'capture',
  BOOT_SMOKE_EMAIL: 'boot-check@example.test',
  BOOT_SMOKE_PASSWORD: randomBytes(24).toString('hex'),
  OPENFARM_HERDING_RUNS_DIR: join(directory, 'herding-runs'),
  OPENFARM_FIRMWARE_TRUSTED_PUBKEY_PEM: firmware.publicKey,
  OPENFARM_AUDIT_SIGNING_PRIVATE_KEY_PEM: pem('ed25519').privateKey,
  OPENFARM_ENTITLEMENT_PRIVATE_KEY_PEM: pem('ed25519').privateKey,
}

const BUDDY = 'node_modules/@stacksjs/buddy/dist/cli.js'

function run(label: string, args: string[], timeout = 120_000): void {
  const result = Bun.spawnSync([process.execPath, '--no-env-file', ...args], { env, stdout: 'pipe', stderr: 'pipe', timeout })
  if (result.exitCode !== 0) {
    console.error(`${label} failed (exit ${result.exitCode}):\n${(result.stdout.toString() + result.stderr.toString()).slice(-3000)}`)
    process.exit(1)
  }
  console.log(`ok   ${label}`)
}

const servers: ReturnType<typeof Bun.spawn>[] = []
const output: Record<string, string> = {}
let exitCode = 1

function start(name: string, args: string[], extraEnv: Record<string, string> = {}): ReturnType<typeof Bun.spawn> {
  const server = Bun.spawn([process.execPath, '--no-env-file', ...args], { env: { ...env, ...extraEnv }, stdout: 'pipe', stderr: 'pipe', detached: true })
  servers.push(server)
  for (const stream of [server.stdout, server.stderr]) {
    void (async () => {
      for await (const chunk of stream as ReadableStream<Uint8Array>)
        output[name] = ((output[name] ?? '') + new TextDecoder().decode(chunk)).slice(-20_000)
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

/** Sign in the way the login page does and open the dashboard with that session. */
async function signIn(base: string): Promise<string> {
  const response = await fetch(`${base}/api/auth/sign-in`, {
    method: 'POST',
    headers: { 'Accept': 'text/html', 'Content-Type': 'application/x-www-form-urlencoded', 'Origin': base },
    body: new URLSearchParams({ email: env.BOOT_SMOKE_EMAIL!, password: env.BOOT_SMOKE_PASSWORD! }),
    redirect: 'manual',
    signal: AbortSignal.timeout(20_000),
  })
  const destination = response.headers.get('location') ?? ''
  if (response.status !== 303 || !destination.endsWith('/dashboard'))
    throw new Error(`sign-in answered ${response.status} ${destination}`)
  const cookie = response.headers.getSetCookie().map(value => value.split(';')[0]).join('; ')
  const page = await fetch(`${base}/dashboard`, { headers: { Accept: 'text/html', Cookie: cookie }, redirect: 'manual', signal: AbortSignal.timeout(20_000) })
  if (page.status !== 200 || !(await page.text()).includes('</html>'))
    throw new Error(`the dashboard answered ${page.status} ${page.headers.get('location') ?? ''}`)
  return 'signed in and opened the dashboard'
}

/**
 * Wait for the first entry of app/Scheduler.ts, the capability flights at
 * 05:30. When that file cannot load, the framework warns, keeps its own tasks
 * and stays up, so a running process alone proves nothing.
 */
async function scheduleLoaded(): Promise<string> {
  const deadline = Date.now() + LISTEN_DEADLINE_MS
  while (!output.scheduler?.includes('pattern: 30 5 * * *')) {
    if (Date.now() > deadline)
      throw new Error('app/Scheduler.ts did not register its tasks')
    await Bun.sleep(250)
  }
  return 'loaded app/Scheduler.ts'
}

/** Wait until the worker has taken every seeded job, and none has failed. */
async function queuesDrained(): Promise<string> {
  const database = new Database(env.DB_DATABASE_PATH!, { readonly: true })
  const count = (table: string) => (database.query(`SELECT COUNT(*) AS rows FROM ${table}`).get() as { rows: number }).rows
  try {
    const deadline = Date.now() + LISTEN_DEADLINE_MS
    while (count('jobs') > 0) {
      if (Date.now() > deadline)
        throw new Error(`${count('jobs')} job(s) still waiting after ${LISTEN_DEADLINE_MS / 1000} s`)
      await Bun.sleep(250)
    }
    if (count('failed_jobs') > 0)
      throw new Error(`${count('failed_jobs')} job(s) failed`)
    return 'finished a job on each queue'
  }
  finally {
    database.close()
  }
}

/** The limits the smoke requests spent are on disk, so a restart keeps them. */
async function limitsKept(): Promise<string> {
  const limits = new Database(join(directory, 'rate-limits.sqlite'), { readonly: true })
  try {
    const { rows } = limits.query('SELECT COUNT(*) AS rows FROM rate_limits').get() as { rows: number }
    if (rows === 0)
      throw new Error('no request limit was stored')
    return `${rows} request limit(s) stored`
  }
  finally {
    limits.close()
  }
}

async function check(path: string, work: () => Promise<string>): Promise<{ path: string, ok: boolean, detail: string }> {
  return work().then(detail => ({ path, ok: true, detail }), (error: unknown) => ({ path, ok: false, detail: error instanceof Error ? error.message : String(error) }))
}
try {
  // In the order config/cloud.ts runs them for `main`.
  run('production posture', ['cloud/check-production-posture.ts'])
  run('site:discovery', [BUDDY, 'site:discovery'])
  run('herding:precompute', [BUDDY, 'herding:precompute', '--dir', env.OPENFARM_HERDING_RUNS_DIR!], 600_000)
  run('migrate', [BUDDY, 'migrate'])
  run('queue:table', [BUDDY, 'queue:table'])
  run('catalog:sync', [BUDDY, 'catalog:sync'])
  run('seeded an account and two jobs', ['.github/scripts/boot-seed.ts'])

  const started = Date.now()
  const api = start('api', [BUNDLES.api], { PORT: String(apiPort) })
  const site = start('site', [BUNDLES.site], { PORT: String(port) })
  await Promise.all([listening('the API process', api, apiPort, started), listening('the site', site, port, started)])
  console.log(`ok   both processes listening after ${((Date.now() - started) / 1000).toFixed(1)} s`)
  const daemons = Object.entries(DAEMONS).map(([name, args]) => ({ name, process: start(name, args) }))

  const results = await smoke(`http://127.0.0.1:${port}`)
  // The playground serves its built-in scenarios from the runs precomputed
  // above; a run that fails to load is computed in the request instead.
  const playground = await fetch(`http://127.0.0.1:${port}/playground/herding`, { headers: { Accept: 'text/html' }, signal: AbortSignal.timeout(20_000) })
    .then(async response => response.ok && (await response.text()).includes('</html>') ? null : `answered ${response.status}`)
    .catch((error: unknown) => error instanceof Error ? error.message : String(error))
  results.push({ path: '/playground/herding', ok: playground === null, detail: playground ?? 'ok' })
  results.push(await check('sign-in', () => signIn(`http://127.0.0.1:${port}`)))
  results.push(await check('request limits', limitsKept))
  results.push(await check('scheduler', scheduleLoaded))
  results.push(await check('queue worker', queuesDrained))
  for (const daemon of daemons) {
    const code = daemon.process.exitCode
    results.push({ path: `${daemon.name} process`, ok: code === null, detail: code === null ? 'still running' : `exited with code ${code}` })
  }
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
  if (exitCode !== 0) {
    for (const [name, text] of Object.entries(output))
      console.error(`--- ${name} output (tail) ---\n${text.slice(-2000)}`)
  }
  rmSync(directory, { recursive: true, force: true })
}
process.exit(exitCode)
