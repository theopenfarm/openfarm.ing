import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

/**
 * ANSI / Unicode-BiDi Log-Injection Firewall, W3C SRI Manifest Helper,
 * and SHA-256 File-Integrity Monitor (FIM) for critical app configuration files.
 */

const ANSI_RE = /\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07\x1b]*(?:\x07|\x1b\\))/g
const BIDI_RE = /[\u202a-\u202e\u2066-\u2069\u200e\u200f]/g
const CTRL_RE = /[\x00-\x1f\x7f]/g

export function sanitizeTelemetryString(raw: string, maxLength = 512): string {
  const clean = raw
    .replace(ANSI_RE, '')
    .replace(BIDI_RE, '')
    .replace(/[\r\n]+/g, ' ')
    .replace(CTRL_RE, '')
    .trim()
  return clean.length > maxLength ? `${clean.slice(0, maxLength)}...[truncated]` : clean
}

export function computeAssetSri(content: string | Uint8Array, algorithm: 'sha256' | 'sha384' | 'sha512' = 'sha384'): string {
  return `${algorithm}-${createHash(algorithm).update(content).digest('base64')}`
}

const CRITICAL_FIM_PATHS = [
  'config/security.ts',
  'config/cors.ts',
  'config/server.ts',
  'app/Gates.ts',
  'app/Middleware/FarmScope.ts',
  'public/.well-known/security.txt',
]

export function snapshotCriticalConfigFim(rootDir = process.cwd()): {
  fileCount: number
  files: Record<string, string>
  baselineDigestSha256: string
  missingFiles: string[]
} {
  const files: Record<string, string> = {}
  const missingFiles: string[] = []
  for (const rel of CRITICAL_FIM_PATHS) {
    const abs = join(rootDir, rel)
    if (!existsSync(abs)) {
      missingFiles.push(rel)
      continue
    }
    const content = readFileSync(abs)
    files[rel] = createHash('sha256').update(content).digest('hex')
  }
  const baselineDigestSha256 = createHash('sha256').update(JSON.stringify(files)).digest('hex')
  return {
    fileCount: Object.keys(files).length,
    files,
    baselineDigestSha256,
    missingFiles,
  }
}
