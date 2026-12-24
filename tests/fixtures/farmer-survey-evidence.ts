import type { BrowserSurveyFixture } from './farmer-planning-browser'
import assert from 'node:assert/strict'
import { Database } from 'bun:sqlite'
import { createHash } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { authCookieName } from '@stacksjs/auth'
import { db } from '@stacksjs/database'

interface TestGrower { user: number, farmId: number, fieldId: number, token: string }

async function run(argv: string[]) {
  const child = Bun.spawn(argv, { stdout: 'pipe', stderr: 'pipe', timeout: 95000 })
  const [stdout, stderr, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited])
  return { stdout, stderr, code }
}

export async function verifyFarmerSurveyEvidence(api: URL, first: TestGrower, second: TestGrower, executable: string, sample: string, database: string, checkBrowser?: (sample: BrowserSurveyFixture) => Promise<void>) {
  const root = await mkdtemp(join(tmpdir(), 'farmer-survey-evidence-'))
  try {
  const declaration = JSON.parse(await readFile(sample, 'utf8'))
  const request = join(root, 'evidence-request.json'), directory = join(root, 'retained-survey')
  const bytes = Buffer.from(JSON.stringify({ ...declaration, context: { ...declaration.context, farmId: first.farmId, fieldId: first.fieldId } }) + '\n')
  await writeFile(request, bytes, { mode: 0o600, flag: 'wx' })
  const collected = await run([executable, 'farming:collect', request, directory])
  assert.equal(collected.code, 0, collected.stderr)
  const attempt = JSON.parse(collected.stdout).attempt.manifestSha256
  const admit = (principal: number, sha256 = attempt, retained = directory) => run([process.execPath, '--no-install', '--no-env-file', 'node_modules/@stacksjs/buddy/dist/cli.js', 'surveys:import', String(principal), retained, sha256])
  const requestAs = (path: string, token?: string) => fetch(new URL(path, api), { headers: token ? { Cookie: `${authCookieName()}=${token}` } : undefined })
  const list = `/api/agriculture/survey-evidence/fields/${first.farmId}/${first.fieldId}`
  assert.equal((await requestAs(list)).status, 401)
  assert.equal((await requestAs(list, second.token)).status, 404)
  assert.equal((await admit(second.user)).code, 1)
  assert.equal((await admit(first.user, '0'.repeat(64))).code, 1)
  assert.deepEqual((await (await requestAs(list, first.token)).json()).data, [])

  const sqlite = new Database(database)
  try {
    sqlite.run(`CREATE TRIGGER refuse_evidence_mid_write BEFORE INSERT ON survey_evidence_files
      WHEN (SELECT COUNT(*) FROM survey_evidence_files WHERE evidence_id = NEW.evidence_id) = 2
      BEGIN SELECT RAISE(ABORT, 'intentional private fixture failure'); END`)
    const failure = await admit(first.user)
    assert.equal(failure.code, 1)
    assert.equal((sqlite.query('SELECT COUNT(*) AS n FROM survey_evidence').get() as { n: number }).n, 0)
    assert.equal((sqlite.query('SELECT COUNT(*) AS n FROM survey_evidence_files').get() as { n: number }).n, 0)
  }
  finally {
    sqlite.run('DROP TRIGGER IF EXISTS refuse_evidence_mid_write')
    sqlite.close()
  }

  const imported = await admit(first.user)
  assert.equal(imported.code, 0, imported.stderr)
  const receipt = JSON.parse(imported.stdout)
  assert.equal(receipt.imported, true)
  assert.equal(receipt.status, 'completed')
  const repeated = await admit(first.user)
  assert.equal(repeated.code, 0, repeated.stderr)
  assert.deepEqual(JSON.parse(repeated.stdout), { ...receipt, imported: false })
  const listing = await requestAs(list, first.token)
  assert.equal(listing.status, 200, await listing.clone().text())
  assert.match(listing.headers.get('cache-control') ?? '', /private, no-store/)
  assert.equal((await listing.json()).data.length, 1)
  const url = `/api/agriculture/survey-evidence/${receipt.id}`
  const detail = await requestAs(url, first.token)
  assert.equal(detail.status, 200, await detail.clone().text())
  const evidence = (await detail.json()).data
  assert.equal(evidence.attemptSha256, attempt)
  assert.equal(evidence.summary.datasetFiles, 134)
  assert.equal(evidence.files.length, 140)
  assert.equal(evidence.summary.synthetic, true)
  assert.equal(evidence.summary.physicalFlightEnabled, false)
  assert.equal(evidence.summary.captures, 32)
  assert.equal(evidence.sourceSha256, createHash('sha256').update(bytes).digest('hex'))
  const plane = evidence.files.find((file: { path: string }) => file.path.endsWith('.uint16le'))
  assert(plane)
  const download = `${url}/files/${plane.id}`
  const fetched = await requestAs(download, first.token)
  assert.equal(fetched.status, 200, await fetched.clone().text())
  assert.match(fetched.headers.get('content-disposition') ?? '', /^attachment;/)
  assert.deepEqual(Buffer.from(await fetched.arrayBuffer()), await readFile(join(directory, plane.path)))
  const stored = new Database(database)
  try {
    for (const table of ['missions', 'detections', 'treatment_maps'])
      assert.equal((stored.query(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n, 0)
    const row = stored.query('SELECT content FROM survey_evidence_files WHERE id = ?').get(plane.id) as { content: Uint8Array }
    assert(row.content.length > 0, 'the file is kept as bytes')
    try {
      stored.run('UPDATE survey_evidence_files SET content = ? WHERE id = ?', [new Uint8Array(3), plane.id])
      assert.equal((await requestAs(download, first.token)).status, 503)
    }
    finally {
      stored.run('UPDATE survey_evidence_files SET content = ? WHERE id = ?', [row.content, plane.id])
    }
  }
  finally { stored.close() }
  assert.equal((await requestAs(url, second.token)).status, 404)
  assert.equal((await requestAs(download, second.token)).status, 404)

  const planePath = join(directory, plane.path)
  const original = await readFile(planePath)
  if (checkBrowser) {
    const partialRequest = join(root, 'evidence-partial-request.json'), partialDirectory = join(root, 'retained-partial-survey')
    const partialDeclaration = JSON.parse(bytes.toString('utf8'))
    partialDeclaration.simulation.scenario = 'camera-loss'
    await writeFile(partialRequest, JSON.stringify(partialDeclaration), { mode: 0o600, flag: 'wx' })
    const collectedPartial = await run([executable, 'farming:collect', partialRequest, partialDirectory])
    assert.equal(collectedPartial.code, 2, collectedPartial.stderr)
    const partial = await admit(first.user, JSON.parse(collectedPartial.stdout).attempt.manifestSha256, partialDirectory)
    assert.equal(partial.code, 0, partial.stderr)
    const partialReceipt = JSON.parse(partial.stdout)
    assert.equal(partialReceipt.status, 'aborted')
    await checkBrowser({ attemptSha256: attempt, receiptId: receipt.id, partialReceiptId: partialReceipt.id, fileId: plane.id, filePath: plane.path, fileSha256: plane.sha256 })
  }
  const damaged = Buffer.from(original)
  damaged[0] = damaged[0]! ^ 0xff
  await writeFile(planePath, damaged)
  assert.equal((await admit(first.user)).code, 1)
  await writeFile(planePath, original)

  await db.updateTable('fields').set({ status: 'archived' }).where('id', '=', first.fieldId).execute()
  assert.equal((await requestAs(download, first.token)).status, 404)
  await db.updateTable('fields').set({ status: 'active' }).where('id', '=', first.fieldId).execute()
  await db.updateTable('farms').set({ user_id: second.user }).where('id', '=', first.farmId).execute()
  assert.equal((await requestAs(download, first.token)).status, 404)
  assert.equal((await requestAs(download, second.token)).status, 404)
  await db.updateTable('farms').set({ user_id: first.user }).where('id', '=', first.farmId).execute()
  console.log(JSON.stringify({ oracle: 'native-farmer-survey-evidence', twoTenants: true, unchangedBinary: true, corruptSourceDenied: true, duplicateReused: true, partialWriteRolledBack: true, archiveAndTransferDenied: true }))
  }
  finally {
    await rm(root, { recursive: true, force: true }).catch(() => {})
  }
}
