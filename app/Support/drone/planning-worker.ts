import { createHash } from 'node:crypto'
import { constants, createWriteStream } from 'node:fs'
import { chmod, lstat, mkdtemp, open, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { isAbsolute, join, resolve } from 'node:path'
import { Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { runBoundedProcess } from '@stacksjs/cli/process'
import { log } from '@stacksjs/logging'
import { parseJsonText } from '@stacksjs/router'
import { parsePlanningPreview, previewLimit } from './planning-wire'

const maxWorkerBytes = 256 * 1024 * 1024
const rejectedDiagnostic = 'Farming planning preview unavailable: invalid declaration, rejected plan or output failure\n'

export const planningWorkerBundle = 'cloud/drone-worker'
const targetTriple = `${process.platform}-${process.arch}`

function validWorkerDigest(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9a-f]{64}$/.test(value)
}

async function bundledWorker() {
  const directory = resolve(planningWorkerBundle)
  const manifest = await open(join(directory, 'manifest.json'), constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW)
  try {
    const info = await manifest.stat()
    if (!info.isFile() || !info.size || info.size > 256)
      return null
    const buffer = Buffer.alloc(257)
    let bytesRead = 0
    while (bytesRead < buffer.length) {
      const read = await manifest.read(buffer, bytesRead, buffer.length - bytesRead, bytesRead)
      if (!read.bytesRead)
        break
      bytesRead += read.bytesRead
    }
    if (bytesRead !== info.size)
      return null
    const value = parseJsonText(new TextDecoder('utf-8', { fatal: true }).decode(buffer.subarray(0, bytesRead)), { rejectDuplicateKeys: true }) as Record<string, unknown>
    if (value?.target !== targetTriple || value.wireVersion !== 1 || !validWorkerDigest(value.sha256))
      return null
    return { path: join(directory, 'drone'), sha256: value.sha256, target: targetTriple }
  }
  finally {
    await manifest.close()
  }
}

export function resolvePlanningWorker() {
  return process.env.FARM_DRONE_WORKER_BUNDLE === '1' ? bundledWorker() : pinnedWorker()
}

function pinnedWorker() {
  const path = process.env.FARM_DRONE_WORKER_PATH
  const sha256 = process.env.FARM_DRONE_WORKER_SHA256
  const target = process.env.FARM_DRONE_WORKER_TARGET
  const wire = process.env.FARM_DRONE_WORKER_WIRE_VERSION
  if (!path || !isAbsolute(path) || !validWorkerDigest(sha256)
    || target !== targetTriple || wire !== '1')
    return null
  return { path, sha256, target }
}

/** Only the checked private copy is executable. Changing the configured name during staging cannot change those bytes. */
export async function stageWorker(path: string, expectedSha: string, staged: string, signal: AbortSignal) {
  const input = await open(path, constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW)
  try {
    const info = await input.stat()
    if (!info.isFile() || info.size < 1 || info.size > maxWorkerBytes || (info.mode & 0o111) === 0)
      throw new Error('worker-file')

    const hash = createHash('sha256')
    let bytes = 0
    const observe = new Transform({
      transform(chunk: Buffer, _encoding, done) {
        bytes += chunk.length
        if (bytes > info.size) {
          done(new Error('worker-size'))
          return
        }
        hash.update(chunk)
        done(null, chunk)
      },
    })
    await pipeline(input.createReadStream({ autoClose: false }), observe, createWriteStream(staged, { flags: 'wx', mode: 0o600 }), { signal })
    if (bytes !== info.size || hash.digest('hex') !== expectedSha)
      throw new Error('worker-digest')
    await chmod(staged, 0o500)
  }
  finally {
    await input.close()
  }
}

interface CachedWorker {
  key: string
  directory: string
  executable: string
}

let cachedWorker: CachedWorker | null = null
let stagingInFlight: Promise<CachedWorker> | null = null

async function acquireVerifiedExecutable(path: string, expectedSha: string, signal: AbortSignal): Promise<string> {
  const info = await lstat(path)
  if (!info.isFile() || info.size < 1 || info.size > maxWorkerBytes || (info.mode & 0o111) === 0)
    throw new Error('worker-file')

  const key = `${path}:${expectedSha}:${info.size}:${info.mtimeMs}`
  if (cachedWorker?.key === key) {
    try {
      const stagedInfo = await lstat(cachedWorker.executable)
      if (stagedInfo.isFile() && stagedInfo.size === info.size && (stagedInfo.mode & 0o777) === 0o500)
        return cachedWorker.executable
    }
    catch {
      cachedWorker = null
    }
  }

  if (stagingInFlight) {
    const pending = await stagingInFlight
    if (pending.key === key)
      return pending.executable
  }

  const stagePromise = (async () => {
    const cacheDir = await mkdtemp(join(tmpdir(), 'open-farming-drone-bin-'))
    const executable = join(cacheDir, 'drone')
    try {
      await stageWorker(path, expectedSha, executable, signal)
      const previous = cachedWorker
      const next: CachedWorker = { key, directory: cacheDir, executable }
      cachedWorker = next
      if (previous && previous.directory !== cacheDir)
        void rm(previous.directory, { recursive: true, force: true }).catch(() => {})
      return next
    }
    catch (error) {
      await rm(cacheDir, { recursive: true, force: true }).catch(() => {})
      throw error
    }
  })()

  stagingInFlight = stagePromise
  try {
    return (await stagePromise).executable
  }
  finally {
    if (stagingInFlight === stagePromise)
      stagingInFlight = null
  }
}

type Declaration = Parameters<typeof parsePlanningPreview>[1]

/** The native process helper returns only after exit and complete bounded output, or after cancellation and reaping. */
export async function planWithDroneWorker(text: string, declaration: Declaration, signal: AbortSignal) {
  const attemptSignal = AbortSignal.any([signal, AbortSignal.timeout(10_000)])
  let directory: string | undefined
  let phase = 'stage'
  let result:
    | { status: 'unavailable' | 'rejected' | 'timed-out' }
    | { status: 'planned', preview: ReturnType<typeof parsePlanningPreview>, worker: { sha256: string, target: string, wireVersion: 1 } }
    = { status: 'unavailable' }
  try {
    const worker = await resolvePlanningWorker()
    attemptSignal.throwIfAborted()
    if (!worker)
      return result
    directory = await mkdtemp(join(tmpdir(), 'open-farming-drone-'))
    const executable = await acquireVerifiedExecutable(worker.path, worker.sha256, attemptSignal)
    phase = 'input'
    const bytes = Buffer.from(text, 'utf8')
    const source = { sha256: createHash('sha256').update(bytes).digest('hex'), byteLength: bytes.length }
    const input = join(directory, 'request.json')
    await writeFile(input, bytes, { mode: 0o400, flag: 'wx', signal: attemptSignal })
    phase = 'worker'
    const child = await runBoundedProcess([executable, 'farming:plan', input], {
      cwd: directory,
      env: { LC_ALL: 'C', TMPDIR: directory },
      timeoutMs: 8_000,
      stdoutBytes: previewLimit,
      stderrBytes: 512,
      strictUtf8: true,
      signal: attemptSignal,
      label: 'Drone planning preview',
    })
    attemptSignal.throwIfAborted()
    if (child.exitCode === 1 && child.stdout === '' && child.stderr === rejectedDiagnostic) {
      result = { status: 'rejected' }
    }
    else {
      phase = 'response'
      if (child.exitCode !== 0 || child.stderr !== '')
        throw new Error('worker-result')
      result = {
        status: 'planned',
        preview: parsePlanningPreview(child.stdout, declaration, source),
        worker: { sha256: worker.sha256, target: worker.target, wireVersion: 1 },
      }
    }
  }
  catch (error) {
    const reason = error instanceof Error ? error.message.slice(0, 120) : 'unknown'
    log.warn(`Drone planning preview unavailable during ${phase}: ${reason}`)
    if (attemptSignal.aborted)
      result = { status: 'timed-out' }
  }
  if (directory) {
    try {
      await rm(directory, { recursive: true, force: true })
    }
    catch {
      log.warn('Drone planning preview workspace cleanup failed')
      result = { status: 'unavailable' }
    }
  }
  return attemptSignal.aborted ? { status: 'timed-out' as const } : result
}
