import { createHash } from 'node:crypto'
import { constants } from 'node:fs'
import { lstat, mkdir, mkdtemp, open, opendir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { isAbsolute, join } from 'node:path'
import { runBoundedProcess } from '@stacksjs/cli/process'
import { sqliteWriteOptions } from '@stacksjs/database'
import { transaction } from '@stacksjs/orm'
import { parseJsonText } from '@stacksjs/router'
import { holdingId } from '../farmer-ownership'
import { planningFieldRevision } from './planning-fields'
import { resolvePlanningWorker, stageWorker } from './planning-worker'

const maxFiles = 1031
const fileLimit = 16 * 1024 * 1024
const totalLimit = 161 * 1024 * 1024
const statuses = ['completed', 'incomplete', 'aborted', 'blocked'] as const

const attemptFiles = new Set(['request.json', 'producer.json', 'result.json', 'dataset-manifest.json', 'manifest.json'])
const datasetFiles = new Set(['recording.json', 'livestock-observations.json', 'layer.json', 'parcels.json', 'layer.geojson', 'README.txt', 'manifest.json'])

interface EvidenceFile {
  path: string
  sha256: string
  bytes: Buffer
}

interface EvidenceScope {
  farmId: number
  fieldId: number
}

export function surveyEvidenceDigest(value: string | Uint8Array) {
  return createHash('sha256').update(value).digest('hex')
}

function digest(value: unknown): value is string {
  return typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)
}

function refused(): never {
  throw new Error('survey-evidence-unavailable')
}

function scopeFrom(input: unknown): EvidenceScope {
  const value = input as Partial<EvidenceScope> | null
  const farmId = typeof value?.farmId === 'number' ? holdingId(value.farmId) : null
  const fieldId = typeof value?.fieldId === 'number' ? holdingId(value.fieldId) : null
  if (!farmId || !fieldId)
    return refused()
  return { farmId, fieldId }
}

async function copyVerifiedInput(source: string, destination: string) {
  const files: EvidenceFile[] = []
  let remaining = totalLimit
  const collect = async (folder: string, permitted: (name: string) => boolean, subfolders: string[] = []) => {
    const parent = join(source, folder)
    if (!(await lstat(parent)).isDirectory())
      return refused()
    await mkdir(join(destination, folder), { mode: 0o700 })
    const entries = await opendir(parent)
    for await (const item of entries) {
      if (subfolders.includes(item.name) && item.isDirectory())
        continue
      if (!item.isFile() || !permitted(item.name) || files.length >= maxFiles)
        return refused()
      const path = `${folder}/${item.name}`
      const file = await open(join(source, path), constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW)
      try {
        const info = await file.stat()
        if (!info.isFile() || info.size > fileLimit || info.size > remaining)
          return refused()
        const buffer = Buffer.alloc(info.size + 1)
        let offset = 0
        while (offset < buffer.length) {
          const { bytesRead } = await file.read(buffer, offset, buffer.length - offset, null)
          if (!bytesRead)
            break
          offset += bytesRead
        }
        const after = await file.stat()
        if (offset !== info.size || info.size !== after.size || info.mtimeMs !== after.mtimeMs || info.ctimeMs !== after.ctimeMs)
          return refused()
        const bytes = buffer.subarray(0, offset)
        await writeFile(join(destination, path), bytes, { mode: 0o400, flag: 'wx' })
        remaining -= offset
        files.push({ path, bytes, sha256: surveyEvidenceDigest(bytes) })
      }
      finally { await file.close() }
    }
  }

  if (!(await lstat(source)).isDirectory())
    return refused()
  const root = await opendir(source)
  for await (const entry of root)
    if (!entry.isDirectory() || !['attempt', 'dataset'].includes(entry.name))
      return refused()
  await mkdir(destination, { mode: 0o700 })
  await collect('attempt', name => attemptFiles.has(name))
  await collect('dataset', name => datasetFiles.has(name), ['images', 'bands'])
  await collect('dataset/images', name => /^photo-\d+\.png$/.test(name))
  await collect('dataset/bands', name => /^photo-\d+(?:\.json|-(?:red|nir)\.uint16le)$/.test(name))
  return files
}

function verifyEnvelope(stdout: string, exit: number | null, scope: EvidenceScope, attempt: EvidenceFile, request: EvidenceFile, datasetCount: number) {
  const result = parseJsonText(stdout, { rejectDuplicateKeys: true }) as Record<string, any>
  const record = result?.record
  const status = record?.outcome?.status
  const responseScope = scopeFrom(record?.context)
  if (result.version !== 1 || result.kind !== 'farming-synthetic-collection-verification-summary' || result.producerAuthenticated !== false
    || result.verifiedDatasetFiles !== datasetCount || result.attempt?.manifestPath !== 'attempt/manifest.json'
    || result.attempt.manifestSha256 !== attempt.sha256 || result.attempt.manifestByteLength !== attempt.bytes.length
    || record.version !== 1 || record.kind !== 'farming-synthetic-collection-preview' || record.synthetic !== true
    || record.source?.sha256 !== request.sha256 || record.source.byteLength !== request.bytes.length
    || responseScope.farmId !== scope.farmId || responseScope.fieldId !== scope.fieldId
    || !statuses.includes(status) || exit !== (status === 'completed' ? 0 : 2)
    || [record.ownershipVerified, record.geometryVerified, record.physicalFlightEnabled, record.physicalCalibrationVerified, record.physicalAgronomyVerified, record.dispatchPerformed, record.operationalMissionCompleted, record.fullSensorReplayPerformed].some(flag => flag !== false)
    || !Number.isFinite(record.layer?.fieldAreaM2) || record.layer.fieldAreaM2 <= 0
    || !Number.isFinite(record.layer?.observedAreaM2) || record.layer.observedAreaM2 < 0
    || record.layer.observedAreaM2 > record.layer.fieldAreaM2 * (1 + 1e-9)
    || !Number.isSafeInteger(record.outcome?.captures) || record.outcome.captures < 0 || typeof record.outcome?.reason !== 'string')
    return refused()
  return { status: status as typeof statuses[number], reason: String(record.outcome.reason), captures: Number(record.outcome.captures), fieldAreaM2: Number(record.layer.fieldAreaM2), observedAreaM2: Number(record.layer.observedAreaM2) }
}

/** Published metadata and every source file commit together under the same live field revision. */
export async function importSurveyEvidence(principal: number, directory: string, attemptSha256: string, outerSignal?: AbortSignal) {
  if (!holdingId(principal) || !isAbsolute(directory) || !digest(attemptSha256))
    return refused()
  const workspace = await mkdtemp(join(tmpdir(), 'open-farming-survey-'))
  try {
    outerSignal?.throwIfAborted()
    const source = join(workspace, 'collection')
    const files = await copyVerifiedInput(directory, source)
    const attempt = files.find(file => file.path === 'attempt/manifest.json')
    const request = files.find(file => file.path === 'attempt/request.json')
    if (!attempt || !request || attempt.sha256 !== attemptSha256 || request.bytes.length > 262144)
      return refused()
    const declaration = parseJsonText(new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(request.bytes), { rejectDuplicateKeys: true }) as Record<string, unknown>
    const scope = scopeFrom(declaration?.context)
    const revision = await planningFieldRevision(principal, scope.farmId, scope.fieldId)
    if (!revision)
      return refused()

    const worker = await resolvePlanningWorker()
    if (!worker)
      return refused()
    const executable = join(workspace, 'drone')
    const signal = outerSignal ? AbortSignal.any([outerSignal, AbortSignal.timeout(90_000)]) : AbortSignal.timeout(90_000)
    await stageWorker(worker.path, worker.sha256, executable, signal)
    const result = await runBoundedProcess([executable, 'farming:verify', source, attemptSha256, '--summary'], {
      cwd: workspace, env: { LC_ALL: 'C', TMPDIR: workspace }, timeoutMs: 75_000, stdoutBytes: 16384, stderrBytes: 512,
      strictUtf8: true, signal, label: 'Drone evidence verification',
    })
    if (result.stderr !== '' || signal.aborted)
      return refused()
    const count = files.filter(file => file.path.startsWith('dataset/') && file.path !== 'dataset/manifest.json').length
    const summary = verifyEnvelope(result.stdout, result.exitCode, scope, attempt, request, count)

    return await transaction(async (tx) => {
      if (await planningFieldRevision(principal, scope.farmId, scope.fieldId, tx) !== revision)
        return refused()
      const existing = await tx.selectFrom('survey_evidence').select(['id', 'field_revision'])
        .where('principal_id', '=', principal).where('farm_id', '=', scope.farmId).where('field_id', '=', scope.fieldId)
        .where('attempt_sha256', '=', attemptSha256).executeTakeFirst()
      const fieldRevision = surveyEvidenceDigest(revision)
      if (existing) {
        if (existing.field_revision !== fieldRevision)
          return refused()
        return { id: Number(existing.id), imported: false, status: summary.status }
      }
      const row = await tx.insertInto('survey_evidence').values({
        principal_id: principal, farm_id: scope.farmId, field_id: scope.fieldId, field_revision: fieldRevision,
        attempt_sha256: attemptSha256, source_sha256: request.sha256, verifier_sha256: worker.sha256, status: summary.status,
        verification_json: JSON.stringify({ ...summary, datasetFiles: count, synthetic: true, physicalFlightEnabled: false }),
      }).returning('id').executeTakeFirstOrThrow()
      const evidenceId = Number(row.id)
      for (const file of files)
        await tx.insertInto('survey_evidence_files').values({ evidence_id: evidenceId, relative_path: file.path, sha256: file.sha256, byte_length: file.bytes.length, content_base64: file.bytes.toString('base64') }).execute()
      return { id: evidenceId, imported: true, status: summary.status }
    }, { ...sqliteWriteOptions(), isolation: 'serializable' })
  }
  finally {
    await rm(workspace, { recursive: true, force: true })
  }
}
