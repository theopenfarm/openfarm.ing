/**
 * Validation for the public field-visit enquiry (`POST /api/demo-requests`).
 *
 * Kept apart from the action so the rules can be tested without a database,
 * and so the form's own constraints in `contact.stx` can be checked against
 * the same numbers.
 */

export const ENQUIRY_MAX_HECTARES = 1_000_000

/** The `segment` a farmer picks when none of the listed operations fits. */
export const ENQUIRY_OTHER_SEGMENT = 'other'

/**
 * Why an enquiry was refused. Each code has its own message on the contact
 * page, and the JSON answer carries it so a script can show that message
 * without a reload.
 */
export type EnquiryRefusal = 'name' | 'email' | 'hectares' | 'segment'

export interface EnquiryFields {
  name: string
  email: string
  farmName: string
  segment: string
  hectares: number | null
  message: string
  source: string
}

export type EnquiryResult =
  | { ok: true, value: EnquiryFields }
  | { ok: false, code: EnquiryRefusal }

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

function text(value: unknown): string {
  return value === undefined || value === null ? '' : String(value).trim()
}

/**
 * Read an area as farmers in English, German and Dutch write it. Thousands may
 * be grouped with a point, comma or space and the decimals marked with either
 * mark: `1,234` and `1.234` are both 1234 ha (groups of three after a whole
 * number), while `12,5`, `12.75` and `0,250` are decimals. When both marks
 * appear the last is the decimal mark. Anything else is NaN.
 */
export function parseHectares(raw: string): number {
  const value = raw.replace(/[\s\u00A0\u202F']/g, '')
  if (!/^\d[\d.,]*$/.test(value) || /[.,]$/.test(value))
    return Number.NaN
  const marks = [...value.matchAll(/[.,]/g)].map(m => m[0])
  const lastMark = value.search(/[.,][^.,]*$/)
  const grouped = (whole: string, mark: string) => {
    const groups = whole.split(mark)
    return groups[0]!.length >= 1 && groups[0]!.length <= 3 && groups[0] !== '0' && groups.slice(1).every(g => /^\d{3}$/.test(g))
      ? groups.join('')
      : null
  }
  if (marks.length === 0)
    return Number(value)
  if (new Set(marks).size === 2) {
    // The last mark is the decimal one; every other must be the other mark, grouping thousands.
    const decimal = value[lastMark]!
    const whole = value.slice(0, lastMark)
    const groupMark = decimal === ',' ? '.' : ','
    if (whole.includes(decimal))
      return Number.NaN
    const digits = grouped(whole, groupMark)
    return digits === null ? Number.NaN : Number(`${digits}.${value.slice(lastMark + 1)}`)
  }
  const mark = marks[0]!
  if (marks.length > 1) {
    const digits = grouped(value, mark)
    return digits === null ? Number.NaN : Number(digits)
  }
  const [whole, fraction] = value.split(mark) as [string, string]
  if (fraction.length === 3 && whole !== '0' && whole.length <= 3)
    return Number(whole + fraction)
  return Number(`${whole}.${fraction}`)
}

/**
 * Check one submission. `knownSegments` is the use-case slugs the form
 * offered; anything else is refused rather than stored, so the lead list only
 * ever holds operations the team can act on.
 */
export function validateEnquiry(input: (key: string) => unknown, knownSegments: Iterable<string>): EnquiryResult {
  const name = text(input('name'))
  if (name.length < 2)
    return { ok: false, code: 'name' }

  const email = text(input('email')).toLowerCase()
  if (email.length > 254 || !EMAIL.test(email))
    return { ok: false, code: 'email' }

  const rawHectares = text(input('hectares'))
  let hectares: number | null = null
  if (rawHectares !== '') {
    const parsed = parseHectares(rawHectares)
    if (!Number.isFinite(parsed) || parsed < 0 || parsed > ENQUIRY_MAX_HECTARES)
      return { ok: false, code: 'hectares' }
    hectares = Math.round(parsed * 100) / 100
  }

  const segment = text(input('segment'))
  if (segment !== '' && segment !== ENQUIRY_OTHER_SEGMENT && !new Set(knownSegments).has(segment))
    return { ok: false, code: 'segment' }

  return {
    ok: true,
    value: {
      name: name.slice(0, 160),
      email,
      farmName: text(input('farm_name')).slice(0, 200),
      segment,
      hectares,
      message: text(input('message')).slice(0, 2000),
      source: (text(input('source')) || 'contact').slice(0, 160),
    },
  }
}
