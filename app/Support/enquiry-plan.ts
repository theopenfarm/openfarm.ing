/** The ways of buying on the pricing page, in the order it lists them. */
export const ENQUIRY_PLANS = ['field', 'season', 'fleet'] as const

export type EnquiryPlan = typeof ENQUIRY_PLANS[number]

/** What a link into the contact page may preselect. Anything unknown is dropped. */
export interface EnquiryPrefill {
  segment: string
  plan: EnquiryPlan | ''
  /** Stored with the enquiry, so the reply can answer the plan that was asked about. */
  source: string
}

/** Read `?segment=` and `?plan=` from a contact link, keeping only values the form itself offers. */
export function enquiryPrefill(params: URLSearchParams, knownSegments: Iterable<string>): EnquiryPrefill {
  const segment = params.get('segment') ?? ''
  const plan = ENQUIRY_PLANS.find(name => name === params.get('plan')) ?? ''
  return {
    segment: new Set(knownSegments).has(segment) ? segment : '',
    plan,
    source: plan ? `pricing-${plan}` : 'contact',
  }
}
