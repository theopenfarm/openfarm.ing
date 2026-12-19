import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import process from 'node:process'
import { defineCommand, log } from '@stacksjs/cli'
import { snapshotCriticalConfigFim } from '../Support/security/log-fim-guard'

export const FIM_BASELINE_RELATIVE_PATH = 'config/fim-baseline.json'

export interface FimBaselineDocument {
  baselineDigestSha256: string
  files: Record<string, string>
}

export default defineCommand({
  name: 'ops:fim-audit',
  description: 'Verify SHA-256 File-Integrity Monitor (FIM) digests of critical security configs, gates, and middleware against config/fim-baseline.json',
  options: {
    '--update-baseline': { description: 'Write current SHA-256 digests to config/fim-baseline.json', default: false },
  },

  async handle(options) {
    try {
      const rootDir = process.cwd()
      const baselinePath = join(rootDir, FIM_BASELINE_RELATIVE_PATH)
      const updateRequested = Boolean(options?.updateBaseline) || process.argv.includes('--update-baseline')
      const snap = snapshotCriticalConfigFim(rootDir)

      for (const [path, digest] of Object.entries(snap.files)) {
        log.info(`[ops:fim-audit] ${path} sha256=${digest.slice(0, 16)}...`)
      }
      if (snap.missingFiles.length > 0) {
        log.error(`[ops:fim-audit] Missing critical file(s): ${snap.missingFiles.join(', ')}`)
        process.exitCode = 1
        return
      }

      if (updateRequested) {
        const next: FimBaselineDocument = {
          baselineDigestSha256: snap.baselineDigestSha256,
          files: snap.files,
        }
        writeFileSync(baselinePath, `${JSON.stringify(next, null, 2)}\n`, 'utf8')
        log.success(`[ops:fim-audit] Updated committed baseline ${FIM_BASELINE_RELATIVE_PATH} (${snap.fileCount} files, baseline=${snap.baselineDigestSha256.slice(0, 20)}...)`)
        return
      }

      if (!existsSync(baselinePath)) {
        log.error(`[ops:fim-audit] Committed FIM baseline ${FIM_BASELINE_RELATIVE_PATH} is missing. Run with --update-baseline and review in git.`)
        process.exitCode = 1
        return
      }

      const expected = JSON.parse(readFileSync(baselinePath, 'utf8')) as Partial<FimBaselineDocument>
      const mismatches: string[] = []
      for (const [relPath, actualHash] of Object.entries(snap.files)) {
        const expectedHash = expected.files?.[relPath]
        if (expectedHash !== actualHash)
          mismatches.push(`${relPath} (expected ${(expectedHash ?? 'missing').slice(0, 12)}, got ${actualHash.slice(0, 12)})`)
      }
      if (expected.baselineDigestSha256 !== snap.baselineDigestSha256)
        mismatches.push(`aggregate baseline digest mismatch (expected ${String(expected.baselineDigestSha256 ?? '').slice(0, 12)}, got ${snap.baselineDigestSha256.slice(0, 12)})`)

      if (mismatches.length > 0) {
        log.error(`[ops:fim-audit] FIM integrity drift detected:\n  - ${mismatches.join('\n  - ')}`)
        process.exitCode = 1
        return
      }

      log.info(`[ops:fim-audit] Verified ${snap.fileCount} critical file(s) against ${FIM_BASELINE_RELATIVE_PATH}, baseline=${snap.baselineDigestSha256.slice(0, 20)}...`)
    }
    catch (error) {
      log.error(`[ops:fim-audit] Fatal error: ${error instanceof Error ? error.message : String(error)}`)
      process.exitCode = 1
    }
    finally {
      await log.flush()
    }
  },
})
