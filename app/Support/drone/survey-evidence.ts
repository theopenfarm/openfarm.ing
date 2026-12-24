import { Buffer } from 'node:buffer'
import { createHash } from 'node:crypto'
import { constants } from 'node:fs'
import { lstat, mkdir, mkdtemp, open, opendir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { isAbsolute, join } from 'node:path'
import { runBoundedProcess } from '@stacksjs/cli/process'
import { sqliteWriteOptions } from '@stacksjs/database'
import { log } from '@stacksjs/logging'

import { parseJsonText } from '@stacksjs/router'
import { holdingId } from '../farmer-ownership'
import { inTransaction } from '../transaction'
import { planningFieldRevision } from './planning-fields'
import { parseStoredTimestamp } from '../stored-time'
import { acquireVerifiedExecutable, resolvePlanningWorker } from './planning-worker'
import { storedFile } from '../stored-files'

const maxFiles = 1031
const fileLimit = 16 * 1024 * 1024
const totalLimit = 161 * 1024 * 1024
const statuses = ['completed', 'incomplete', 'aborted', 'blocked'] as const

const attemptFiles = new Set(['request.json', 'producer.json', 'result.json', 'dataset-manifest.json', 'manifest.json'])
const datasetFiles = new Set(['recording.json', 'livestock-observations.json', 'layer.json', 'parcels.json', 'layer.geojson', 'README.txt', 'manifest.json'])

interface EvidenceFile {
  path: string
  sha256: string
  byteLength: number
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

function refused(reason: string): never {
  log.warn(`[survey-evidence] refused: ${reason}`)
  throw new Error('survey-evidence-unavailable')
}

function scopeFrom(input: unknown): EvidenceScope {
  const value = input as Partial<EvidenceScope> | null
  const farmId = typeof value?.farmId === 'number' ? holdingId(value.farmId) : null
  const fieldId = typeof value?.fieldId === 'number' ? holdingId(value.fieldId) : null
  if (!farmId || !fieldId)
    return refused('invalid-scope')
  return { farmId, fieldId }
}

/**
 * Copy and hash every verified input file into `destination` without retaining
 * up to 161 MB of Buffers in RAM across verification and DB insertion.
 */
async function copyVerifiedInput(source: string, destination: string, outerSignal?: AbortSignal): Promise<{ files: EvidenceFile[], requestBytes: Buffer | null }> {
  const files: EvidenceFile[] = []
  let requestBytes: Buffer | null = null
  let remaining = totalLimit

  const collect = async (folder: string, permitted: (name: string) => boolean, subfolders: string[] = [], optional = false) => {
    outerSignal?.throwIfAborted()
    const parent = join(source, folder)
    let parentInfo
    try {
      parentInfo = await lstat(parent)
    }
    catch (error) {
      if (optional && (error as NodeJS.ErrnoException)?.code === 'ENOENT')
        return
      return refused(`missing-folder:${folder}`)
    }
    if (!parentInfo.isDirectory())
      return refused(`non-directory:${folder}`)
    await mkdir(join(destination, folder), { mode: 0o700 })
    const entries = await opendir(parent)
    for await (const item of entries) {
      outerSignal?.throwIfAborted()
      if (subfolders.includes(item.name) && item.isDirectory())
        continue
      if (!item.isFile() || !permitted(item.name) || files.length >= maxFiles)
        return refused(`disallowed-entry:${folder}/${item.name}`)
      const path = `${folder}/${item.name}`
      const file = await open(join(source, path), constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW)
      try {
        const info = await file.stat()
        if (!info.isFile() || info.size > fileLimit || info.size > remaining)
          return refused(`file-size-limit:${path}`)
        const buffer = Buffer.alloc(info.size + 1)
        let offset = 0
        while (offset < buffer.length) {
          outerSignal?.throwIfAborted()
          const { bytesRead } = await file.read(buffer, offset, buffer.length - offset, null)
          if (!bytesRead)
            break
          offset += bytesRead
        }
        const after = await file.stat()
        if (offset !== info.size || info.size !== after.size || info.mtimeMs !== after.mtimeMs || info.ctimeMs !== after.ctimeMs)
          return refused(`concurrent-modification:${path}`)
        const bytes = buffer.subarray(0, offset)
        await writeFile(join(destination, path), bytes, { mode: 0o400, flag: 'wx' })
        remaining -= offset
        const sha256 = surveyEvidenceDigest(bytes)
        files.push({ path, byteLength: offset, sha256 })
        if (path === 'attempt/request.json' && offset <= 262_144)
          requestBytes = Buffer.from(bytes)
      }
      finally { await file.close() }
    }
  }

  if (!(await lstat(source)).isDirectory())
    return refused('source-not-directory')
  const root = await opendir(source)
  for await (const entry of root) {
    outerSignal?.throwIfAborted()
    if (!entry.isDirectory() || !['attempt', 'dataset'].includes(entry.name))
      return refused(`unexpected-root-entry:${entry.name}`)
  }
  await mkdir(destination, { mode: 0o700 })
  await collect('attempt', name => attemptFiles.has(name))
  await collect('dataset', name => datasetFiles.has(name), ['images', 'bands'])
  // Valid 0-capture aborted/blocked surveys may omit empty images/bands subfolders.
  await collect('dataset/images', name => /^photo-\d+\.png$/.test(name), [], true)
  await collect('dataset/bands', name => /^photo-\d+(?:\.json|-(?:red|nir)\.uint16le)$/.test(name), [], true)
  return { files, requestBytes }
}

function verifyEnvelope(stdout: string, exit: number | null, scope: EvidenceScope, attempt: EvidenceFile, request: EvidenceFile, datasetCount: number) {
  const result = parseJsonText(stdout, { rejectDuplicateKeys: true }) as Record<string, any>
  const record = result?.record
  const status = record?.outcome?.status
  const responseScope = scopeFrom(record?.context)
  if (result.version !== 1 || result.kind !== 'farming-synthetic-collection-verification-summary' || result.producerAuthenticated !== false
    || result.verifiedDatasetFiles !== datasetCount || result.attempt?.manifestPath !== 'attempt/manifest.json'
    || result.attempt.manifestSha256 !== attempt.sha256 || result.attempt.manifestByteLength !== attempt.byteLength
    || record.version !== 1 || record.kind !== 'farming-synthetic-collection-preview' || record.synthetic !== true
    || record.source?.sha256 !== request.sha256 || record.source.byteLength !== request.byteLength
    || responseScope.farmId !== scope.farmId || responseScope.fieldId !== scope.fieldId
    || !statuses.includes(status) || exit !== (status === 'completed' ? 0 : 2)
    || [record.ownershipVerified, record.geometryVerified, record.physicalFlightEnabled, record.physicalCalibrationVerified, record.physicalAgronomyVerified, record.dispatchPerformed, record.operationalMissionCompleted, record.fullSensorReplayPerformed].some(flag => flag !== false)
    || !Number.isFinite(record.layer?.fieldAreaM2) || record.layer.fieldAreaM2 <= 0
    || !Number.isFinite(record.layer?.observedAreaM2) || record.layer.observedAreaM2 < 0
    || record.layer.observedAreaM2 > record.layer.fieldAreaM2 * (1 + 1e-9)
    || !Number.isSafeInteger(record.outcome?.captures) || record.outcome.captures < 0 || typeof record.outcome?.reason !== 'string')
    return refused('verification-envelope-mismatch')
  return { status: status as typeof statuses[number], reason: String(record.outcome.reason), captures: Number(record.outcome.captures), fieldAreaM2: Number(record.layer.fieldAreaM2), observedAreaM2: Number(record.layer.observedAreaM2) }
}

/** How long a receipt may sit unfinished before another import may take it over. */
const STALE_IMPORT_MS = 15 * 60_000

/** Removes a receipt whose import did not finish, and the files it stored so far. */
async function discardEvidence(evidenceId: number): Promise<void> {
  try {
    await inTransaction(async (tx) => {
      await tx.deleteFrom('survey_evidence_files').where('evidence_id', '=', evidenceId).execute()
      await tx.deleteFrom('survey_evidence').where('id', '=', evidenceId).where('files_committed_at', 'is', null).execute()
    }, sqliteWriteOptions())
  }
  catch (error) {
    log.error(`[survey-evidence] could not remove unfinished receipt ${evidenceId}: ${error instanceof Error ? error.message : String(error)}`)
  }
}

/**
 * Published metadata and every source file under the same live field
 * revision. The receipt only becomes visible once its last file is stored.
 */
export async function importSurveyEvidence(principal: number, directory: string, attemptSha256: string, outerSignal?: AbortSignal) {
  if (!holdingId(principal) || !isAbsolute(directory) || !digest(attemptSha256))
    return refused('invalid-arguments')
  const workspace = await mkdtemp(join(tmpdir(), 'open-farming-survey-'))
  let workerLease: { executable: string, release: () => void } | undefined
  try {
    outerSignal?.throwIfAborted()
    const source = join(workspace, 'collection')
    const { files, requestBytes } = await copyVerifiedInput(directory, source, outerSignal)
    const attempt = files.find(file => file.path === 'attempt/manifest.json')
    const request = files.find(file => file.path === 'attempt/request.json')
    if (!attempt || !request || !requestBytes || attempt.sha256 !== attemptSha256 || request.byteLength > 262144)
      return refused('attempt-or-request-mismatch')
    const declaration = parseJsonText(new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(requestBytes), { rejectDuplicateKeys: true }) as Record<string, unknown>
    const scope = scopeFrom(declaration?.context)
    const revision = await planningFieldRevision(principal, scope.farmId, scope.fieldId)
    if (!revision)
      return refused('field-not-available')

    const worker = await resolvePlanningWorker()
    if (!worker)
      return refused('worker-not-configured')
    const signal = outerSignal ? AbortSignal.any([outerSignal, AbortSignal.timeout(90_000)]) : AbortSignal.timeout(90_000)
    workerLease = await acquireVerifiedExecutable(worker.path, worker.sha256, signal)
    const result = await runBoundedProcess([workerLease.executable, 'farming:verify', source, attemptSha256, '--summary'], {
      cwd: workspace, env: { LC_ALL: 'C', TMPDIR: workspace }, timeoutMs: 75_000, stdoutBytes: 16384, stderrBytes: 512,
      strictUtf8: true, signal, label: 'Drone evidence verification',
    })
    if (result.stderr !== '' || signal.aborted)
      return refused('worker-verification-failed')
    const count = files.filter(file => file.path.startsWith('dataset/') && file.path !== 'dataset/manifest.json').length
    const summary = verifyEnvelope(result.stdout, result.exitCode, scope, attempt, request, count)

    // The receipt is claimed in one short write, each file is stored in a
    // write of its own, and a last short write marks the receipt complete.
    // Holding one write transaction across every file stalled every other
    // writer of the shared database for as long as up to 161 MB took to copy.
    const fieldRevision = surveyEvidenceDigest(revision)
    const claim = await inTransaction(async (tx) => {
      if (await planningFieldRevision(principal, scope.farmId, scope.fieldId, tx) !== revision)
        return refused('field-revision-changed')
      const existing = await tx.selectFrom('survey_evidence')
        .select(['id', 'field_revision', 'source_sha256', 'verifier_sha256', 'status', 'files_committed_at', 'created_at'])
        .where('principal_id', '=', principal).where('farm_id', '=', scope.farmId).where('field_id', '=', scope.fieldId)
        .where('attempt_sha256', '=', attemptSha256).executeTakeFirst()
      if (existing?.files_committed_at) {
        if (existing.field_revision !== fieldRevision
          || existing.source_sha256 !== request.sha256
          || existing.verifier_sha256 !== worker.sha256
          || existing.status !== summary.status)
          return refused('existing-evidence-digest-mismatch')
        return { id: Number(existing.id), imported: false as const }
      }
      if (existing) {
        // Another import of this attempt is still storing its files, unless
        // it stopped long ago without cleaning up.
        const startedAt = parseStoredTimestamp(String(existing.created_at ?? ''))
        if (startedAt === null || Date.now() - startedAt < STALE_IMPORT_MS)
          return refused('import-in-progress')
        await tx.deleteFrom('survey_evidence_files').where('evidence_id', '=', Number(existing.id)).execute()
        await tx.deleteFrom('survey_evidence').where('id', '=', Number(existing.id)).execute()
      }
      const row = await tx.insertInto('survey_evidence').values({
        principal_id: principal, farm_id: scope.farmId, field_id: scope.fieldId, field_revision: fieldRevision,
        attempt_sha256: attemptSha256, source_sha256: request.sha256, verifier_sha256: worker.sha256, status: summary.status,
        verification_json: JSON.stringify({ ...summary, datasetFiles: count, synthetic: true, physicalFlightEnabled: false }),
      }).returning('id').executeTakeFirstOrThrow()
      return { id: Number(row.id), imported: true as const }
    }, sqliteWriteOptions())
    if (!claim.imported)
      return { id: claim.id, imported: false, status: summary.status }

    const evidenceId = claim.id
    try {
      // One file in memory at a time, straight from the private workspace.
      for (const file of files) {
        outerSignal?.throwIfAborted()
        const stagedBytes = await readFile(join(source, file.path))
        if (stagedBytes.length !== file.byteLength || surveyEvidenceDigest(stagedBytes) !== file.sha256)
          refused(`staged-file-tampered:${file.path}`)
        await inTransaction(async (tx) => {
          await tx.insertInto('survey_evidence_files').values({
            evidence_id: evidenceId,
            relative_path: file.path,
            sha256: file.sha256,
            byte_length: file.byteLength,
            ...storedFile(stagedBytes),
          }).execute()
        }, sqliteWriteOptions())
      }
      const committed = await inTransaction(async (tx) => {
        if (await planningFieldRevision(principal, scope.farmId, scope.fieldId, tx) !== revision)
          return false
        const stored = await tx.selectFrom('survey_evidence_files').select(['id'])
          .where('evidence_id', '=', evidenceId).execute()
        if (stored.length !== files.length)
          return false
        await tx.updateTable('survey_evidence').set({ files_committed_at: new Date().toISOString() })
          .where('id', '=', evidenceId).where('files_committed_at', 'is', null).execute()
        return true
      }, sqliteWriteOptions())
      if (!committed)
        refused('field-revision-changed')
    }
    catch (error) {
      await discardEvidence(evidenceId)
      throw error
    }
    return { id: evidenceId, imported: true, status: summary.status }
  }
  finally {
    workerLease?.release()
    await rm(workspace, { recursive: true, force: true })
  }
}
