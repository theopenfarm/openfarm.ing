import { defineCommand, log } from '@stacksjs/cli'

export interface RegulatorySunsetRule {
  policyId: string
  title: string
  deprecationAt?: string
  enforceAt?: string
  sunsetAt: string
  successorUrl: string
}

export interface RegulatorySunsetStatus {
  policyId: string
  title: string
  phase: 'active' | 'deprecated' | 'enforce_block' | 'sunset'
  daysUntilSunset: number
  shouldWarn: boolean
  shouldBlock: boolean
  headers: Record<string, string>
}

export const OPENFARMING_REGULATORY_SUNSETS: readonly RegulatorySunsetRule[] = [
  {
    policyId: 'eu-fgas-virgin-gwp2500',
    title: 'EU F-Gas 2024/573 Virgin High-GWP (>= 2500) Refill Ban',
    deprecationAt: '2024-07-01T00:00:00Z',
    enforceAt: '2025-01-01T00:00:00Z',
    sunsetAt: '2025-01-01T00:00:00Z',
    successorUrl: 'https://openfarm.ing/docs/guide/operations',
  },
  {
    policyId: 'eu-ai-act-high-risk',
    title: 'EU AI Act (Reg. 2024/1689) High-Risk HITL Governance',
    deprecationAt: '2026-02-02T00:00:00Z',
    enforceAt: '2026-08-02T00:00:00Z',
    sunsetAt: '2026-08-02T00:00:00Z',
    successorUrl: 'https://openfarm.ing/docs/guide/security',
  },
  {
    policyId: 'eu-cra-vuln-reporting',
    title: 'EU Cyber Resilience Act (CRA) 24h Vulnerability & SBOM Duty',
    deprecationAt: '2026-06-01T00:00:00Z',
    enforceAt: '2026-09-11T00:00:00Z',
    sunsetAt: '2027-12-11T00:00:00Z',
    successorUrl: 'https://openfarm.ing/docs/guide/security',
  },
  {
    policyId: 'legacy-tls-1-1',
    title: 'Legacy TLS 1.0/1.1 & SHA-1 Webhook Deprecation',
    deprecationAt: '2025-01-01T00:00:00Z',
    enforceAt: '2026-01-01T00:00:00Z',
    sunsetAt: '2026-01-01T00:00:00Z',
    successorUrl: 'https://openfarm.ing/docs/guide/api',
  },
]

export function auditRegulatoryPolicySunsets(
  nowMs = Date.now(),
  rules: readonly RegulatorySunsetRule[] = OPENFARMING_REGULATORY_SUNSETS,
): {
  evaluatedAt: string
  total: number
  warningCount: number
  enforcedOrSunsetCount: number
  items: RegulatorySunsetStatus[]
} {
  const items: RegulatorySunsetStatus[] = rules.map((rule) => {
    const sunsetMs = Date.parse(rule.sunsetAt)
    const enforceMs = rule.enforceAt ? Date.parse(rule.enforceAt) : sunsetMs
    const depMs = rule.deprecationAt ? Date.parse(rule.deprecationAt) : Number.POSITIVE_INFINITY
    const daysUntilSunset = Math.ceil((sunsetMs - nowMs) / 86_400_000)

    let phase: RegulatorySunsetStatus['phase'] = 'active'
    if (nowMs >= sunsetMs) phase = 'sunset'
    else if (nowMs >= enforceMs) phase = 'enforce_block'
    else if (nowMs >= depMs) phase = 'deprecated'

    const headers: Record<string, string> = {
      Sunset: new Date(sunsetMs).toUTCString(),
      Link: `<${rule.successorUrl}>; rel="sunset"`,
    }
    if (rule.deprecationAt && Number.isFinite(depMs)) {
      headers.Deprecation = `@${Math.floor(depMs / 1000)}`
    }

    return {
      policyId: rule.policyId,
      title: rule.title,
      phase,
      daysUntilSunset,
      shouldWarn: phase === 'deprecated' || (phase === 'active' && daysUntilSunset <= 60),
      shouldBlock: phase === 'enforce_block' || phase === 'sunset',
      headers,
    }
  })

  return {
    evaluatedAt: new Date(nowMs).toISOString(),
    total: items.length,
    warningCount: items.filter(i => i.shouldWarn).length,
    enforcedOrSunsetCount: items.filter(i => i.shouldBlock).length,
    items,
  }
}

export default defineCommand({
  name: 'ops:sunset-audit',
  description: 'Audit RFC 8594 API and EU regulatory policy sunset deadlines (EU CRA, EU AI Act, F-Gas, TLS)',

  async handle() {
    const report = auditRegulatoryPolicySunsets()
    log.info(`[ops:sunset-audit] total=${report.total} warnings=${report.warningCount} enforced_or_sunset=${report.enforcedOrSunsetCount}`)
    for (const item of report.items) {
      log.info(`  - [${item.phase}] ${item.policyId}: ${item.title} (daysUntilSunset=${item.daysUntilSunset})`)
    }
  },
})
