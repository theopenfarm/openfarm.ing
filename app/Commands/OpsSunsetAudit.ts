import process from 'node:process'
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
    successorUrl: 'https://openfarm.ing/docs/guide/cyber-physical-security',
  },
  {
    policyId: 'eu-cra-vuln-reporting',
    title: 'EU Cyber Resilience Act (CRA) 24h Vulnerability & SBOM Duty',
    deprecationAt: '2026-06-01T00:00:00Z',
    enforceAt: '2026-09-11T00:00:00Z',
    sunsetAt: '2027-12-11T00:00:00Z',
    successorUrl: 'https://openfarm.ing/docs/guide/cyber-physical-security',
  },
  {
    policyId: 'legacy-tls-1-1',
    title: 'Legacy TLS 1.0/1.1 & SHA-1 Webhook Deprecation',
    deprecationAt: '2025-01-01T00:00:00Z',
    enforceAt: '2026-01-01T00:00:00Z',
    sunsetAt: '2026-01-01T00:00:00Z',
    successorUrl: 'https://openfarm.ing/docs/guide/api',
  },
  {
    policyId: 'eu-easa-2019-947-class-marks',
    title: 'EASA (EU) 2019/947 Art. 22 Open Category C-Class Marks & Direct Remote ID Transition',
    deprecationAt: '2023-07-01T00:00:00Z',
    enforceAt: '2024-01-01T00:00:00Z',
    sunsetAt: '2024-01-01T00:00:00Z',
    successorUrl: 'https://openfarm.ing/docs/guide/regulatory-compliance',
  },
  {
    policyId: 'eu-2023-564-ppp-content',
    title: 'Implementing Reg. (EU) 2023/564 Expanded PPP Record Content (EPPO, FLIK, BBCH, Start Time)',
    deprecationAt: '2025-07-01T00:00:00Z',
    enforceAt: '2026-01-01T00:00:00Z',
    sunsetAt: '2026-01-01T00:00:00Z',
    successorUrl: 'https://openfarm.ing/docs/guide/regulatory-compliance',
  },
  {
    policyId: 'eu-2023-564-ppp-electronic',
    title: 'Implementing Reg. (EU) 2023/564 Mandatory Machine-Readable Electronic Spray Records & 30-Day Transfer Limit',
    deprecationAt: '2026-07-01T00:00:00Z',
    enforceAt: '2027-01-01T00:00:00Z',
    sunsetAt: '2027-01-01T00:00:00Z',
    successorUrl: 'https://openfarm.ing/docs/guide/regulatory-compliance',
  },
  {
    policyId: 'eu-machinery-2023-1230',
    title: 'EU Machinery Regulation (EU) 2023/1230 Mandatory Autonomous Ground Machinery Compliance',
    deprecationAt: '2026-07-20T00:00:00Z',
    enforceAt: '2027-01-20T00:00:00Z',
    sunsetAt: '2027-01-20T00:00:00Z',
    successorUrl: 'https://openfarm.ing/docs/robotics/safety-and-regulation',
  },
  {
    policyId: 'de-tierschg-piglet-castration',
    title: 'German TierSchG §5(3) Nr. 1a Anaesthesia-Free Piglet Castration Ban',
    deprecationAt: '2020-07-01T00:00:00Z',
    enforceAt: '2021-01-01T00:00:00Z',
    sunsetAt: '2021-01-01T00:00:00Z',
    successorUrl: 'https://openfarm.ing/docs/guide/regulatory-compliance',
  },
  {
    policyId: 'eu-battery-2023-1542-passport',
    title: 'EU Battery Regulation (EU) 2023/1542 Art. 77 Digital Battery Passport (> 2 kWh Packs)',
    deprecationAt: '2026-08-18T00:00:00Z',
    enforceAt: '2027-02-18T00:00:00Z',
    sunsetAt: '2027-02-18T00:00:00Z',
    successorUrl: 'https://openfarm.ing/docs/guide/regulatory-compliance',
  },
  {
    policyId: 'eu-data-act-2023-2854-switching',
    title: 'EU Data Act (Reg. (EU) 2023/2854) Art. 29 Zero Cloud-Switching & Egress Fees',
    deprecationAt: '2025-09-12T00:00:00Z',
    enforceAt: '2027-01-12T00:00:00Z',
    sunsetAt: '2027-01-12T00:00:00Z',
    successorUrl: 'https://openfarm.ing/docs/guide/regulatory-compliance',
  },
  {
    policyId: 'de-tierschnutztv-sow-mating-crate',
    title: 'German TierSchNutztV §45(11a) End of Individual Mating-Center Sow Crate Transition',
    deprecationAt: '2028-02-09T00:00:00Z',
    enforceAt: '2029-02-09T00:00:00Z',
    sunsetAt: '2029-02-09T00:00:00Z',
    successorUrl: 'https://openfarm.ing/docs/guide/regulatory-compliance',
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

/** Rules whose dates do not parse, or run backwards. */
export function regulatorySunsetRuleProblems(rules: readonly RegulatorySunsetRule[] = OPENFARMING_REGULATORY_SUNSETS): string[] {
  const problems: string[] = []
  for (const rule of rules) {
    const sunset = Date.parse(rule.sunsetAt)
    const enforce = rule.enforceAt ? Date.parse(rule.enforceAt) : sunset
    const deprecation = rule.deprecationAt ? Date.parse(rule.deprecationAt) : enforce
    if (![sunset, enforce, deprecation].every(Number.isFinite))
      problems.push(`${rule.policyId}: a date does not parse`)
    else if (!(deprecation <= enforce && enforce <= sunset))
      problems.push(`${rule.policyId}: deprecation, enforcement and sunset are out of order`)
  }
  return problems
}

export default defineCommand({
  name: 'security:sunset-audit',
  description: 'Audit RFC 8594 API and EU regulatory policy sunset deadlines (EU CRA, EU AI Act, F-Gas, TLS)',

  // A report, not a gate: a rule past its date is a regulation now in force,
  // which the app enforces from then on. Only a rule whose dates do not parse
  // fails, because its phase, and the Sunset headers built from it, would be
  // wrong.
  async handle() {
    const malformed = regulatorySunsetRuleProblems()
    for (const problem of malformed)
      log.error(`[security:sunset-audit] ${problem}`)
    if (malformed.length > 0) {
      process.exitCode = 1
      return
    }
    const report = auditRegulatoryPolicySunsets()
    log.info(`[security:sunset-audit] total=${report.total} warnings=${report.warningCount} enforced_or_sunset=${report.enforcedOrSunsetCount}`)
    for (const item of report.items) {
      const line = `  - [${item.phase}] ${item.policyId}: ${item.title} (daysUntilSunset=${item.daysUntilSunset})`
      if (item.shouldWarn)
        log.warn(line)
      else
        log.info(line)
    }
  },
})
