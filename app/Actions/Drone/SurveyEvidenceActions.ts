import { Buffer } from 'node:buffer'
import { basename } from 'node:path'
import { Action } from '@stacksjs/actions'
import { Auth } from '@stacksjs/auth'
import { db } from '@stacksjs/database'
import { log } from '@stacksjs/logging'
import { planningFieldRevision } from '../../Support/drone/planning-fields'
import { currentPlanningSession, planningResponseHeaders } from '../../Support/drone/planning-session'
import { surveyEvidenceDigest } from '../../Support/drone/survey-evidence'
import { holdingId } from '../../Support/farmer-ownership'

type Session = NonNullable<Awaited<ReturnType<typeof currentPlanningSession>>>

const LIST_PAGE_SIZE = 50

function failure(status: 401 | 404 | 503) {
  const error = { 401: 'farmer-session-required', 404: 'survey-evidence-not-found', 503: 'survey-evidence-unavailable' }[status]
  return Response.json({ error }, { status, headers: planningResponseHeaders })
}

async function currentRevision(session: Session, farmId: number, fieldId: number) {
  const revision = await planningFieldRevision(session.principal, farmId, fieldId)
  return revision ? surveyEvidenceDigest(revision) : null
}

async function reauthorizeStatus(session: Session, farmId: number, fieldId: number, revision: string): Promise<200 | 401 | 404> {
  if (holdingId((await Auth.getUserFromToken(session.token))?.id) !== session.principal)
    return 401
  if (await currentRevision(session, farmId, fieldId) !== revision)
    return 404
  return 200
}

function downloadFilename(relativePath: string): string {
  if (relativePath === 'attempt/manifest.json')
    return 'attempt-manifest.json'
  if (relativePath === 'dataset/manifest.json')
    return 'dataset-manifest.json'
  return basename(relativePath)
}

function isCanonicalBase64(value: string): boolean {
  return value.length % 4 === 0 && /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value)
}

/** RFC 9110 §13.1.2 ETag matching (comma lists and optional W/ weak prefix). */
function matchesIfNoneMatch(header: string | null, etag: string): boolean {
  if (!header)
    return false
  const trimmed = header.trim()
  if (trimmed === '*')
    return true
  const canonical = etag.replace(/^W\//, '')
  return trimmed
    .split(',')
    .map(token => token.trim().replace(/^W\//, ''))
    .some(token => token === canonical)
}

function fields(row: Record<string, unknown>) {
  let summary: unknown = null
  try {
    summary = JSON.parse(String(row.verification_json))
  }
  catch (error) {
    log.warn(`[survey-evidence] invalid verification_json on row ${row.id}: ${error instanceof Error ? error.message : String(error)}`)
  }
  return {
    id: row.id,
    status: row.status,
    summary,
    attemptSha256: row.attempt_sha256,
    sourceSha256: row.source_sha256,
    verifierSha256: row.verifier_sha256,
    createdAt: row.created_at,
  }
}

export const SurveyEvidenceListAction = new Action({
  name: 'SurveyEvidenceListAction',
  description: 'List verified synthetic survey receipts for the signed-in grower and current field revision',
  method: 'GET',
  async handle(request) {
    try {
      const session = await currentPlanningSession(request)
      if (!session)
        return failure(401)
      const farmId = holdingId(request.getParam('farmId')), fieldId = holdingId(request.getParam('fieldId'))
      if (!farmId || !fieldId)
        return failure(404)
      const revision = await currentRevision(session, farmId, fieldId)
      if (!revision)
        return failure(404)

      const beforeId = holdingId(request.get?.('beforeId') ?? new URL(request.url).searchParams.get('beforeId'))
      let query = db.selectFrom('survey_evidence')
        .select(['id', 'status', 'verification_json', 'attempt_sha256', 'source_sha256', 'verifier_sha256', 'created_at'])
        .where('principal_id', '=', session.principal)
        .where('farm_id', '=', farmId)
        .where('field_id', '=', fieldId)
        .where('field_revision', '=', revision)
        // A receipt whose files are still being stored is not a receipt yet.
        .where('files_committed_at', 'is not', null)

      if (beforeId !== null)
        query = query.where('id', '<', beforeId)

      const rows = await query.orderBy('id', 'desc').limit(LIST_PAGE_SIZE + 1).execute()
      const authStatus = await reauthorizeStatus(session, farmId, fieldId, revision)
      if (authStatus !== 200)
        return failure(authStatus)

      const hasMore = rows.length > LIST_PAGE_SIZE
      const page = hasMore ? rows.slice(0, LIST_PAGE_SIZE) : rows
      const nextBeforeId = hasMore ? Number(page[page.length - 1]?.id ?? 0) || null : null

      return Response.json(
        { data: page.map(fields), hasMore, nextBeforeId },
        { headers: planningResponseHeaders },
      )
    }
    catch (error) {
      log.warn(`Survey evidence list unavailable: ${error instanceof Error ? error.message : String(error)}`)
      return failure(503)
    }
  },
})

async function ownedReceipt(session: Session, id: number) {
  const row = await db.selectFrom('survey_evidence')
    .selectAll().where('principal_id', '=', session.principal).where('id', '=', id)
    .where('files_committed_at', 'is not', null).executeTakeFirst()
  const farmId = holdingId(row?.farm_id), fieldId = holdingId(row?.field_id)
  return row && farmId && fieldId && typeof row.field_revision === 'string' && await currentRevision(session, farmId, fieldId) === row.field_revision
    ? { row, farmId, fieldId, revision: row.field_revision }
    : null
}

export const SurveyEvidenceDetailAction = new Action({
  name: 'SurveyEvidenceDetailAction',
  description: 'Read a private survey receipt and its original file identities',
  method: 'GET',
  async handle(request) {
    try {
      const session = await currentPlanningSession(request)
      if (!session)
        return failure(401)
      const id = holdingId(request.getParam('evidenceId'))
      const receipt = id && await ownedReceipt(session, id)
      if (!receipt)
        return failure(404)
      const files = await db.selectFrom('survey_evidence_files').select(['id', 'relative_path', 'sha256', 'byte_length'])
        .where('evidence_id', '=', id).orderBy('relative_path', 'asc').execute()
      const { row, farmId, fieldId, revision } = receipt
      const authStatus = await reauthorizeStatus(session, farmId, fieldId, revision)
      if (authStatus !== 200)
        return failure(authStatus)
      return Response.json({ data: { ...fields(row), farmId, fieldId, files: files.map(file => ({
        id: file.id, path: file.relative_path, sha256: file.sha256, byteLength: file.byte_length,
      })) } }, { headers: planningResponseHeaders })
    }
    catch (error) {
      log.warn(`Survey evidence detail unavailable: ${error instanceof Error ? error.message : String(error)}`)
      return failure(503)
    }
  },
})

export const SurveyEvidenceDownloadAction = new Action({
  name: 'SurveyEvidenceDownloadAction',
  description: 'Download an original verified survey file after checking its stored byte identity',
  method: 'GET',
  async handle(request) {
    try {
      const session = await currentPlanningSession(request)
      if (!session)
        return failure(401)
      const id = holdingId(request.getParam('evidenceId')), fileId = holdingId(request.getParam('fileId'))
      const receipt = id && fileId && await ownedReceipt(session, id)
      if (!receipt)
        return failure(404)

      // Check metadata + If-None-Match before reading/decoding potentially large base64 blobs.
      const meta = await db.selectFrom('survey_evidence_files')
        .select(['relative_path', 'sha256', 'byte_length'])
        .where('evidence_id', '=', id)
        .where('id', '=', fileId)
        .executeTakeFirst()
      if (!meta)
        return failure(404)

      const relativePath = String(meta.relative_path)
      const name = downloadFilename(relativePath)
      if (!/^[A-Z0-9._-]+$/i.test(name))
        return failure(503)

      const { farmId, fieldId, revision } = receipt
      const etag = `"sha256-${String(meta.sha256)}"`
      if (matchesIfNoneMatch(request.headers.get('if-none-match'), etag)) {
        const authStatus = await reauthorizeStatus(session, farmId, fieldId, revision)
        if (authStatus !== 200)
          return failure(authStatus)
        return new Response(null, {
          status: 304,
          headers: { ...planningResponseHeaders, ETag: etag },
        })
      }

      const file = await db.selectFrom('survey_evidence_files')
        .select(['content_base64', 'byte_length', 'sha256'])
        .where('evidence_id', '=', id)
        .where('id', '=', fileId)
        .executeTakeFirst()
      if (!file)
        return failure(404)

      const encoded = String(file.content_base64)
      if (!isCanonicalBase64(encoded))
        return failure(503)
      const bytes = Buffer.from(encoded, 'base64')
      if (bytes.length !== file.byte_length || surveyEvidenceDigest(bytes) !== file.sha256)
        return failure(503)

      const authStatus = await reauthorizeStatus(session, farmId, fieldId, revision)
      if (authStatus !== 200)
        return failure(authStatus)

      const view = new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength)
      return new Response(view, {
        headers: {
          ...planningResponseHeaders,
          'Content-Type': 'application/octet-stream',
          'Content-Disposition': `attachment; filename="${name}"`,
          'Content-Length': String(bytes.length),
          'Content-Security-Policy': 'sandbox',
          'ETag': etag,
          'X-Content-Type-Options': 'nosniff',
        },
      })
    }
    catch (error) {
      log.warn(`Survey evidence download unavailable: ${error instanceof Error ? error.message : String(error)}`)
      return failure(503)
    }
  },
})
