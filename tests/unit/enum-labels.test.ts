import { describe, expect, it } from 'bun:test'
import { readFileSync } from 'node:fs'
import AuthorizedPresence from '../../app/Models/AuthorizedPresence'
import DemoRequest from '../../app/Models/DemoRequest'
import Detection from '../../app/Models/Detection'
import Field from '../../app/Models/Field'
import Herd from '../../app/Models/Herd'
import HerdCount from '../../app/Models/HerdCount'
import HerdMove from '../../app/Models/HerdMove'
import Mission from '../../app/Models/Mission'
import SecurityIncident from '../../app/Models/SecurityIncident'
import SecuritySensor from '../../app/Models/SecuritySensor'
import SurveyEvidence from '../../app/Models/SurveyEvidence'
import { LISTED_STATUSES } from '../../app/Support/admin/farm-list'
import { CLAIM_ROLES, FARM_AMENITIES, FARM_OFFERS, FARM_PRACTICES, POST_KINDS, PRODUCT_CATEGORIES, REPORT_REASONS, REPORT_SUBJECTS } from '../../app/Support/farms/fields'
import { LOT_STAGES } from '../../app/Support/agronomy/lot-traceability'
import { SYSTEM_ABORT_REASONS } from '../../app/Support/herding/moves'
import { WEBHOOK_EVENT_TYPES } from '../../app/Support/integrations/webhooks'
import { EDGE_DEVICE_CLASSES } from '../../app/Support/security/edge-enrollment'
import { EMERGENCY_RESPONDER_KINDS } from '../../app/Support/security/emergency-pass'
import { EASA_OCCURRENCE_KINDS } from '../../app/Support/fleet/easa-occurrence'
import { GDPR_BREACH_DATA_CATEGORIES, GDPR_BREACH_IMPACTS, GDPR_DSAR_RIGHTS, GDPR_DSAR_STATUSES } from '../../app/Support/security/gdpr-governance'
import { INCIDENT_DISMISS_REASONS } from '../../app/Support/security/incidents'
import { SOLO_TASK_TYPES } from '../../app/Support/security/lone-worker-safety'
import { SECURITY_MODES } from '../../app/Support/security/modes'
import { STAFF_ROLE } from '../../app/Support/staff-access'
import { auditActionText } from '../../app/Support/translations'

// Every raw database or computed enum value a page shows goes through
// `{t:enums.<domain>.<value>}`, so each domain must label exactly the values
// its source allows: a value without a label would print its translation key,
// and a label without a value is copy nobody reads.

/** The values a model attribute's `schema.enum([...])` rule allows. */
function modelEnum(model: unknown, attribute: string): string[] {
  const rule = (model as any).getDefinition().attributes[attribute]?.validation?.rule
  const values = rule?.allowedValues
  if (!Array.isArray(values) || values.length === 0)
    throw new Error(`${attribute} has no enum rule`)
  return values.map(String)
}

/**
 * The string literals of a TypeScript union, read from source where the values
 * exist only as a type. `anchor` is the text in front of the union, such as
 * `status: ` or `type LotStage = `; the first occurrence in the file is used.
 */
function sourceUnion(file: string, anchor: string): string[] {
  const text = readFileSync(file, 'utf8')
  const escaped = anchor.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const match = new RegExp(`${escaped}('[\\w-]+'(?:\\s*\\|\\s*'[\\w-]+')*)`).exec(text)
  if (!match)
    throw new Error(`no union after "${anchor}" in ${file}`)
  return [...match[1]!.matchAll(/'([\w-]+)'/g)].map(m => m[1]!)
}

/** The codes the compliance score gives its reasons, read from where each is added. */
function complianceFindingCodes(): string[] {
  const text = readFileSync('app/Support/security/compliance-scorecard.ts', 'utf8')
  return [...new Set([...text.matchAll(/\.add\('\w+', '(\w+)'/g)].map(match => match[1]!))]
}

const DOMAINS: Record<string, () => string[]> = {
  missionStatus: () => modelEnum(Mission, 'status'),
  visitStatus: () => modelEnum(DemoRequest, 'status'),
  fieldStatus: () => modelEnum(Field, 'status'),
  capabilityStatus: () => sourceUnion('app/Support/capabilities.ts', 'type CapabilityStatus = '),
  detectionKind: () => modelEnum(Detection, 'kind'),
  detectionSeverity: () => modelEnum(Detection, 'severity'),
  herdMoveStatus: () => modelEnum(HerdMove, 'status'),
  herdMoveReason: () => modelEnum(HerdMove, 'reason'),
  herdAbortReason: () => [...SYSTEM_ABORT_REASONS],
  fleetMode: () => modelEnum(HerdMove, 'fleet_mode'),
  herdSpecies: () => modelEnum(Herd, 'species'),
  herdStatus: () => modelEnum(Herd, 'status'),
  herdCountSource: () => modelEnum(HerdCount, 'source'),
  pressureProfile: () => modelEnum(Herd, 'pressure_profile'),
  incidentSeverity: () => modelEnum(SecurityIncident, 'severity'),
  incidentStatus: () => modelEnum(SecurityIncident, 'status'),
  threatKind: () => modelEnum(SecurityIncident, 'threat_kind'),
  verificationPlatform: () => modelEnum(SecurityIncident, 'verification_platform'),
  sensorKind: () => modelEnum(SecuritySensor, 'kind'),
  sensorStatus: () => modelEnum(SecuritySensor, 'status'),
  presenceKind: () => modelEnum(AuthorizedPresence, 'kind'),
  securityMode: () => Object.keys(SECURITY_MODES),
  airworthiness: () => sourceUnion('app/Support/fleet/maintenance.ts', 'status: '),
  contractorTicketStatus: () => sourceUnion('app/Support/fleet/contractor-tickets.ts', 'status: '),
  contractorTask: () => sourceUnion('app/Support/fleet/contractor-tickets.ts', 'taskKind: '),
  ballastStatus: () => sourceUnion('app/Support/fleet/tractor-ballast.ts', 'status: '),
  edgeDeviceStatus: () => sourceUnion('app/Support/security/edge-enrollment.ts', 'status: '),
  edgeDeviceClass: () => [...EDGE_DEVICE_CLASSES],
  auditOutcome: () => sourceUnion('app/Support/security/holding-audit.ts', 'outcome: '),
  advisoryCategory: () => sourceUnion('app/Support/security/regional-watch.ts', 'type RegionalAdvisoryCategory = '),
  teamRole: () => [...sourceUnion('app/Support/team/access.ts', 'type FarmTeamRole = '), STAFF_ROLE],
  accessVia: () => sourceUnion('app/Support/dashboard.ts', 'accessVia: '),
  certificateTier: () => sourceUnion('app/Support/security/insurance.ts', 'tier: '),
  lotSaleStatus: () => sourceUnion('app/Support/agronomy/lot-traceability.ts', 'saleStatus: '),
  lotStage: () => [...LOT_STAGES],
  surveyStatus: () => modelEnum(SurveyEvidence, 'status'),
  healthFlagKind: () => sourceUnion('app/Support/herding/welfare-report.ts', 'kind: '),
  agriPvDispatch: () => sourceUnion('app/Support/fleet/microgrid-agripv.ts', 'dispatchAction: '),
  incidentDismissReason: () => [...INCIDENT_DISMISS_REASONS],
  responderKind: () => [...EMERGENCY_RESPONDER_KINDS],
  // A label's key cannot hold the dot an event name has.
  webhookEvent: () => WEBHOOK_EVENT_TYPES.map(event => event.replace('.', '_')),
  farmPractice: () => [...FARM_PRACTICES],
  farmPageStatus: () => [...LISTED_STATUSES],
  farmOffer: () => [...FARM_OFFERS],
  farmAmenity: () => [...FARM_AMENITIES],
  farmProductCategory: () => [...PRODUCT_CATEGORIES],
  farmPostKind: () => [...POST_KINDS],
  farmClaimRole: () => [...CLAIM_ROLES],
  farmReportReason: () => [...REPORT_REASONS],
  farmReportSubject: () => [...REPORT_SUBJECTS],
  soloTask: () => [...SOLO_TASK_TYPES],
  killSwitchReason: () => sourceUnion('app/Support/security/feature-killswitch.ts', 'type HoldingFeatureStateReason = '),
  complianceStatus: () => sourceUnion('app/Support/security/compliance-scorecard.ts', 'type PillarStatus = '),
  complianceFinding: () => complianceFindingCodes(),
  flightOccurrence: () => [...EASA_OCCURRENCE_KINDS],
  gdprBreachCategory: () => [...GDPR_BREACH_DATA_CATEGORIES],
  gdprBreachImpact: () => [...GDPR_BREACH_IMPACTS],
  gdprBreachOutcome: () => sourceUnion('app/Support/security/gdpr-governance.ts', 'triageOutcome: '),
  gdprRight: () => [...GDPR_DSAR_RIGHTS],
  gdprRequestStatus: () => [...GDPR_DSAR_STATUSES],
  deterrentCue: () => sourceUnion('app/Support/security/deterrence.ts', 'type DeterrentCueKind\n  = | '),
  // Audit codes are written where each event is recorded, so there is no closed
  // list either: a code without a label is shown beside "Other activity".
  auditAction: () => Object.keys(enums.en.auditAction ?? {}),
  // A sensor may name any subject, and one without a label is shown as its
  // token, so there is no closed list in code: English is the list, the other
  // languages must label the same subjects, and security-playground-i18n checks
  // that every subject a scenario reaches is on it.
  securitySubject: () => Object.keys(enums.en.securitySubject ?? {}),
}

const LOCALES = ['en', 'de', 'nl'] as const
const enums = Object.fromEntries(LOCALES.map(locale => [
  locale,
  (JSON.parse(readFileSync(`resources/translations/${locale}.json`, 'utf8')) as { enums?: Record<string, Record<string, unknown>> }).enums ?? {},
])) as Record<(typeof LOCALES)[number], Record<string, Record<string, unknown>>>

describe('enum labels', () => {
  it('has a domain for every enum the pages translate, and no others', () => {
    for (const locale of LOCALES)
      expect(Object.keys(enums[locale]).sort(), locale).toEqual(Object.keys(DOMAINS).sort())
  })

  for (const [domain, values] of Object.entries(DOMAINS)) {
    it(`labels every ${domain} value in en, de and nl`, () => {
      const allowed = values()
      expect(allowed.length).toBeGreaterThan(0)
      for (const locale of LOCALES) {
        const labels = enums[locale][domain] ?? {}
        expect(Object.keys(labels).sort(), `${locale}.${domain}`).toEqual([...allowed].sort())
        for (const value of allowed) {
          const label = labels[value]
          expect(typeof label === 'string' && label.trim().length > 0, `${locale}.enums.${domain}.${value}`).toBe(true)
        }
      }
    })
  }
})

describe('an audit log entry', () => {
  it('is named in words, and an entry without a name keeps its code', () => {
    expect(auditActionText('security.emergency_pass.revoke', 'en')).toBe('Emergency pass ended')
    expect(auditActionText('team.access_granted', 'de')).toBe('Teamzugriff vergeben')
    expect(auditActionText('drone.painted_blue', 'nl')).toBe('Andere activiteit (drone.painted_blue)')
    expect(auditActionText('constructor', 'en')).toBe('Other activity (constructor)')
  })
})

// Two pages translate rows by an id from code outside `enums`: the security
// console's mode summaries and the insurer certificate's controls. The same
// rule holds there: one label per id, in every language.
const translations = Object.fromEntries(LOCALES.map(locale => [
  locale,
  JSON.parse(readFileSync(`resources/translations/${locale}.json`, 'utf8')) as Record<string, Record<string, Record<string, unknown>>>,
])) as Record<(typeof LOCALES)[number], Record<string, Record<string, Record<string, unknown>>>>

/** The `id: '...'` values of the object literals in a source file. */
function sourceIds(file: string): string[] {
  return [...readFileSync(file, 'utf8').matchAll(/\bid: '([\w-]+)'/g)].map(m => m[1]!)
}

const KEYED_BY_ID: Record<string, { ids: () => string[], labels: (locale: (typeof LOCALES)[number]) => Record<string, unknown> | undefined }> = {
  'securityConsole.modeSummaries': {
    ids: () => Object.keys(SECURITY_MODES),
    labels: locale => translations[locale].securityConsole?.modeSummaries,
  },
  'sustainabilityConsole.control': {
    ids: () => sourceIds('app/Support/security/insurance.ts'),
    labels: locale => translations[locale].sustainabilityConsole?.control,
  },
}

describe('labels keyed by id', () => {
  for (const [group, { ids, labels }] of Object.entries(KEYED_BY_ID)) {
    it(`labels every ${group} id in en, de and nl`, () => {
      const expected = [...new Set(ids())].sort()
      expect(expected.length).toBeGreaterThan(0)
      for (const locale of LOCALES) {
        const found = labels(locale) ?? {}
        expect(Object.keys(found).sort(), `${locale}.${group}`).toEqual(expected)
        for (const id of expected)
          expect(String(found[id] ?? '').trim().length > 0, `${locale}.${group}.${id}`).toBe(true)
      }
    })
  }
})

// A form that offers a value its action refuses fails only when a farmer
// picks it: the edge enrolment form offered two device classes the enrolment
// code rejects, and missed three it accepts.
describe('form options', () => {
  it('offers exactly the device classes edge enrolment accepts', () => {
    const page = readFileSync('resources/views/dashboard/security.stx', 'utf8')
    const select = /<select name="device_class"[^>]*>([\s\S]*?)<\/select>/.exec(page)?.[1]
    expect(select).toBeDefined()
    const offered = [...select!.matchAll(/<option value="([\w-]+)"/g)].map(m => m[1]!)
    expect(offered.sort()).toEqual([...EDGE_DEVICE_CLASSES].sort())
  })
})
