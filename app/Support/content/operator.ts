/**
 * Who runs openfarm.ing, as the legal notice (/impressum, § 5 DDG) and the
 * privacy notice (/privacy, Art. 13 GDPR) have to name them.
 *
 * These are facts about a real person or company, so they are written here by
 * hand and never derived or defaulted: a legal notice that names the wrong
 * operator is worse than none. Proper names, addresses and identifiers are
 * not translated; everything around them on the pages is a `{t:key}`.
 */

export interface OperatorAddress {
  street: string
  postalCode: string
  city: string
  /** The state or province, for countries whose addresses name one (US: "CA"). */
  region?: string
  /** ISO 3166-1 alpha-2, written out in the reader's language on the page. */
  country: string
}

export interface Operator {
  /** The legal name, with its legal form for a company ("Example GmbH"). */
  name: string
  /** Who represents a company (managing directors). Leave out for a person. */
  representedBy?: string[]
  address: OperatorAddress
  email: string
  phone?: string
  /** The commercial register entry, when there is one. */
  register?: { court: string, number: string }
  /** The VAT identification number under § 27a UStG, when there is one. */
  vatId?: string
  /** Data protection contact, when it is not the operator's own address. */
  dataProtection?: { name?: string, email: string }
  /**
   * The representative in the EU under Art. 27 GDPR, which an operator
   * established outside the EU names when it has one.
   */
  euRepresentative?: { name: string, address: OperatorAddress, email: string }
  /**
   * The lead data protection authority, for an operator established in the
   * EU. Left out for one established elsewhere: a complaint then goes to the
   * authority where the person lives or works (Art. 77 GDPR), and the page
   * says so and points to the full list.
   */
  supervisoryAuthority?: { name: string, url: string }
}

/**
 * The day the privacy notice last changed (YYYY-MM-DD). Moved by hand with
 * every change to what /privacy says, never computed, because the page has to
 * state when its text was last true.
 */
export const PRIVACY_NOTICE_DATE = '2026-12-20'

export const OPERATOR: Operator = {
  name: 'Stacks.js, Inc.',
  representedBy: ['Chris Breuer'],
  address: {
    street: '12665 Village Ln #2306',
    postalCode: '90094',
    city: 'Playa Vista',
    region: 'CA',
    country: 'US',
  },
  // The address the site already prints on the contact page and error pages.
  email: 'hello@openfarm.ing',
}
