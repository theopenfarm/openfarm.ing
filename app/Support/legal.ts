import type { Operator, OperatorAddress } from './content/operator'
import type { SiteLocale } from './translations'
import { integrationGate } from '@stacksjs/env'
import analytics from '../../config/analytics'
import services from '../../config/services'
import { OPERATOR, PRIVACY_NOTICE_DATE } from './content/operator'

/** The operator as the legal pages show them, in the reader's language. */
export interface OperatorForPage {
  name: string
  /** Street, then the town line as the country writes it, then the country in the reader's language. */
  addressLines: string[]
  representedBy: string | null
  email: string
  phone: string | null
  /** The phone number as a `tel:` link wants it: digits and a leading plus. */
  phoneHref: string | null
  register: Operator['register'] | null
  vatId: string | null
  dataProtection: { name: string | null, email: string }
  euRepresentative: { name: string, addressLines: string[], email: string } | null
  supervisoryAuthority: NonNullable<Operator['supervisoryAuthority']> | null
}

const LOCALE_TAGS: Record<SiteLocale, string> = { en: 'en-GB', de: 'de-DE', nl: 'nl-NL' }

/**
 * Countries that write the town line as "City, ST 12345" rather than the
 * European "12345 City". Every other country takes the European order.
 */
const TOWN_LINE_CITY_FIRST = new Set(['US', 'CA', 'AU'])

function addressLines(address: OperatorAddress, locale: SiteLocale): string[] {
  const country = new Intl.DisplayNames([LOCALE_TAGS[locale]], { type: 'region' }).of(address.country) ?? address.country
  const townLine = TOWN_LINE_CITY_FIRST.has(address.country)
    ? `${address.city}${address.region ? `, ${address.region}` : ''} ${address.postalCode}`
    : `${address.postalCode} ${address.city}`
  return [address.street, townLine, country]
}

export function operatorForPage(locale: SiteLocale, operator: Operator = OPERATOR): OperatorForPage {
  return {
    name: operator.name,
    addressLines: addressLines(operator.address, locale),
    representedBy: operator.representedBy?.length ? operator.representedBy.join(', ') : null,
    email: operator.email,
    phone: operator.phone ?? null,
    phoneHref: operator.phone ? operator.phone.replace(/(?!^\+)\D/g, '') : null,
    register: operator.register ?? null,
    vatId: operator.vatId ?? null,
    dataProtection: { name: operator.dataProtection?.name ?? null, email: operator.dataProtection?.email ?? operator.email },
    euRepresentative: operator.euRepresentative
      ? { name: operator.euRepresentative.name, addressLines: addressLines(operator.euRepresentative.address, locale), email: operator.euRepresentative.email }
      : null,
    supervisoryAuthority: operator.supervisoryAuthority ?? null,
  }
}

/** The privacy notice's date, written the way the reader's language writes a date. */
export function privacyNoticeDate(locale: SiteLocale, isoDate: string = PRIVACY_NOTICE_DATE): string {
  const [year, month, day] = isoDate.split('-').map(Number)
  return new Intl.DateTimeFormat(LOCALE_TAGS[locale], { dateStyle: 'long', timeZone: 'UTC' }).format(new Date(Date.UTC(year!, month! - 1, day!)))
}

/** Which outside services this running site actually sends personal data to. */
export interface ActiveProviders {
  /** AnalyticsHQ's script is in every page's head. */
  analytics: boolean
  /** Application logs go to LogHQ. */
  logs: boolean
  /** Error reports go to BugHQ. */
  errors: boolean
  /** Newsletter and visit-request contacts are copied to CommsHQ. */
  mailingList: boolean
}

/**
 * The privacy notice names a service only while the site uses it, so it reads
 * the same switches the integrations do: a key or site id in the environment,
 * and an environment the integration is allowed to run in (config/analytics.ts,
 * config/logging.ts, config/monitoring.ts, app/Support/commshq.ts). It reads
 * the project's own config files, which the server merges over the framework's
 * defaults, so the answer is the same in a page render and in a test.
 */
export function activeProviders(): ActiveProviders {
  const remote = integrationGate(undefined).enabled
  return {
    analytics: analytics.injectHead === true && Boolean(analytics.drivers?.analyticshq?.siteId) && integrationGate({ environments: analytics.environments }).enabled,
    logs: Boolean(services.loghq.key) && remote,
    errors: Boolean(services.bughq.key || process.env.BUGHQ_DSN) && remote,
    mailingList: Boolean(services.commshq.key || process.env.COMMSHQ_KEY) && remote,
  }
}
