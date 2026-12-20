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

  const rawHectares = text(input('hectares')).replace(',', '.')
  let hectares: number | null = null
  if (rawHectares !== '') {
    const parsed = Number(rawHectares)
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
