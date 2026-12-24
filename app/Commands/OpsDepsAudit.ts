import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import process from 'node:process'
import { defineCommand, log } from '@stacksjs/cli'

interface DependencyPolicyFinding {
  section: string
  name: string
  specifier: string
  severity: 'high' | 'medium'
  rule: string
}

const DEFAULT_BLOCKED = new Set(['event-stream', 'flatmap-stream', 'node-ipc-malicious'])

export function auditProjectDependencyPolicy(pkgPath = resolve(process.cwd(), 'package.json')): {
  passed: boolean
  checkedCount: number
  findings: DependencyPolicyFinding[]
} {
  const pkg = JSON.parse(readFileSync(pkgPath, 'utf8')) as Record<string, Record<string, string> | undefined>
  const sections = ['dependencies', 'devDependencies', 'optionalDependencies'] as const
  const findings: DependencyPolicyFinding[] = []
  let checkedCount = 0

  for (const section of sections) {
    const entries = pkg[section] ?? {}
    for (const [name, rawSpec] of Object.entries(entries)) {
      checkedCount += 1
      const spec = String(rawSpec).trim()
      if (DEFAULT_BLOCKED.has(name)) {
        findings.push({ section, name, specifier: spec, severity: 'high', rule: 'blocked_package' })
      }
      if (spec === '*' || spec === 'latest' || spec === 'next') {
        findings.push({ section, name, specifier: spec, severity: 'high', rule: 'unpinned_wildcard' })
      }
      if (spec.startsWith('http://')) {
        findings.push({ section, name, specifier: spec, severity: 'high', rule: 'insecure_http_tarball' })
      }
      if ((spec.startsWith('git+') || spec.startsWith('github:')) && !spec.includes('#')) {
        findings.push({ section, name, specifier: spec, severity: 'medium', rule: 'unpinned_git_ref' })
      }
    }
  }

  return {
    passed: findings.length === 0,
    checkedCount,
    findings,
  }
}

export default defineCommand({
  name: 'security:deps-audit',
  description: 'Audit package.json supply-chain dependency specifiers against wildcards, http:// tarballs, unpinned git refs, and blocked packages',

  async handle() {
    const report = auditProjectDependencyPolicy()
    log.info(`[security:deps-audit] checked=${report.checkedCount} findings=${report.findings.length} passed=${report.passed}`)
    for (const f of report.findings) {
      log.warn(`  - [${f.severity}] ${f.section}.${f.name}="${f.specifier}" (${f.rule})`)
    }
    // CI runs this as a gate, so a finding has to fail the step.
    if (!report.passed)
      process.exitCode = 1
  },
})
