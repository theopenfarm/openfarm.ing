export interface CommandConfig {
  /** The command file name (without .ts extension) */
  file: string
  /** Whether the command is enabled */
  enabled?: boolean
  /** Command aliases */
  aliases?: string[]
}

export type CommandRegistry = Record<string, string | CommandConfig>

/**
 * The application's command registry.
 *
 * Commands listed here will be auto-loaded by the CLI.
 * You can use a simple string (file name) or a config object for more control.
 *
 * @example
 * // Simple registration
 * 'inspire': 'Inspire',
 *
 * // With config
 * 'send-emails': {
 *   file: 'SendEmails',
 *   enabled: true,
 *   aliases: ['emails', 'mail'],
 * },
 */
export default {
  'site:discovery': 'SiteDiscovery',
  // Publishes the capability catalog and the demonstration field. Runs on
  // every deploy (config/cloud.ts preStart), so a content edit ships with it.
  'catalog:sync': 'CatalogSync',
  // Builds the social share cards from the site's photography.
  'og:generate': 'OgImages',
  // Hands the seeded holdings to the demo login, by name rather than by
  // whichever account the seeder happened to pick.
  'demo:account': 'DemoAccount',
  // Adds the livestock demonstration holding and sample recordings to replay.
  // Runs on every deploy after catalog:sync, which clears the demonstration field's.
  'demo:fill': 'DemoFill',
  // Brings farms into the public directory, for staff to check before they show.
  'farms:directory': 'FarmsDirectory',
  // Emails an administrator whose account was made for them a link to choose a password.
  'staff:password-link': 'StaffPasswordLink',
  // Creates or upgrades a verified super-admin account with a forced first-login password change.
  'staff:provision': 'StaffProvision',
  // Attaches a flight's stitched orthomosaic, which is what lets the field
  // map show the ground rather than a plan of it.
  'imagery:attach': 'FieldImagery',
  // Photographs the running site for the documentation, so the pictures in it
  // cannot drift from the interface they describe. Not docs:screenshots, which
  // is the framework's own command and would run in its place.
  'docs:shots': 'DocsScreenshots',
  // Runs the herding controller against the modelled paddocks and prints what
  // it did. The same worlds the playground draws and the tests assert on.
  'herding:sim': 'HerdingSim',
  // Simulates the playground's built-in scenarios into the release, so the
  // server reads each run instead of computing it on a visitor's request.
  // Runs on every deploy (config/cloud.ts preStart).
  'herding:precompute': 'HerdingPrecompute',
  // Imports a verified survey evidence package for an owned farm field.
  'surveys:import': 'SurveyEvidenceImport',
  // Runs farm security drills, GDPR purge, heartbeat watch, and demo baseline seeding.
  'security:ops': 'SecurityOps',
  // Verifies the deploy's newest pre-deploy snapshot. Routine backups are the
  // framework's db:backup and db:restore-test; an app command named db:backup
  // would never run, because buddy prefers its built-in of the same name.
  'db:verify-snapshot': 'DbVerifyBackup',
  // Folds the SQLite write-ahead log back into the database when it has grown.
  'db:checkpoint': 'DbCheckpoint',
  // Walks every holding's SecurityIncident SHA-256 hash chain for tamper-evidence.
  'security:verify-chain': 'SecurityVerifyChain',
  // Audits PHI/REI, TAMG withdrawals, edge key age, water quotas, and CSP telemetry.
  'ops:audit': 'OpsAudit',
  // Reports SQLite DB size, WAL bytes, freelist ratio, and KV namespace row counts.
  'db:stats': 'DbStats',
  // Audits EN/DE/NL translation key parity and interpolation placeholders.
  'i18n:audit': 'I18nAudit',
  // Reports SLO error budget burn rate, break-glass grants, and SIEM OCSF/CEF digests.
  'ops:slo-siem': 'OpsSloSiem',
  // Audits RFC 9116 security.txt staleness, Merkle audit roots, and insurance resilience grades.
  'ops:resilience': 'OpsResilienceAudit',
  // Runs consolidated pre-deploy readiness across security.txt, SLO, Key Transparency, AI Act, and prod posture.
  'ops:readiness': 'OpsFullReadiness',
  // This one, `security:deps-audit` and `security:sunset-audit` check this app's own files and rules. Stacks
  // has built-ins named `ops:*-audit`, and the bare `ops:fim-audit` passes without comparing any baseline.
  // Audits SHA-256 File-Integrity Monitor (FIM) digests over critical security config and middleware files.
  'security:fim-audit': 'OpsFimAudit',
  // Generates an EU Cyber Resilience Act (CRA) CycloneDX v1.5 Software Bill of Materials digest.
  'ops:sbom': 'OpsSbomExport',
  // Audits package.json dependency specifiers against wildcards, http:// tarballs, and unpinned git refs.
  'security:deps-audit': 'OpsDepsAudit',
  // Audits RFC 8594 API and EU regulatory policy sunset cutovers (CRA, AI Act, F-Gas, TLS).
  'security:sunset-audit': 'OpsSunsetAudit',
  // Audits documentation completeness across commands, models, jobs, sidebar/internal links, and copy hygiene.
  'docs:audit': 'DocsAudit',
  // Audits every live holding across EU aviation, plant-protection, TierSchG, and GDPR/BDSG compliance pillars.
  'compliance:audit': 'ComplianceAudit',
} satisfies CommandRegistry
