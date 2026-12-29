import { checkSubmissionSpam } from '@stacksjs/forms/spam'

/** Screen untrusted public form fields before persistence, mail or CRM sync. */
function normalized(value: unknown): string {
  return String(value ?? '').slice(0, 8192).normalize('NFKC').replace(/\p{Cf}/gu, '').trim()
}

const link = /https?:\/\/|www\.|<\s*(?:a\b|script\b|img\b)|\[url[=\]]/i
const promotion = /\b(?:scam service|buy followers|backlinks?|casino bonus|crypto recovery|guest posts?)\b|\bhs=[a-f\d]{16,}/i

// Match combinations from unsolicited pitches, including ones without a URL.
// Use the same signatures for incoming forms and pre-existing inbox rows.
export const campaignPhrases = [
  ['lorem ipsum', 'dolor'],
  ['aliqua', 'occaecat', 'tempor'],
  ['aliquip', 'laboris', 'eiusmod'],
  ['dolor', 'commodo', 'mollit'],
  ['consectetur', 'adipiscing', 'ullamco'],
  ['laborum', 'nostrud', 'occaecat'],
  ['ipsum', 'nostrud', 'proident'],
  ['sellaccs', 'marketing'],
  ['search index', 'google', 'openfarm.ing'],
  ['contact forms', 'messages', 'our service'],
  ['contact forms', 'website outreach'],
  ['forex', 'guaranteed profits'],
  ['private investment company', 'manama'],
  ['read the news', '$', 'per month'],
  ['http', 'rolls-royce phantom'],
  ['http', 'lamborghini aventador'],
  ['http', 'playstation 5 pro'],
  ['http', 'promo code', '$'],
  ['http', 'backlinks'],
  ['seo', 'organic traffic', 'your website'],
  ['boost your website', 'visibility'],
  ['we can help you develop', 'custom app'],
] as const

function campaign(body: string): boolean {
  const text = body.toLowerCase().replace(/\s+/g, ' ')
  return campaignPhrases.some(terms => terms.every(term => text.includes(term)))
    // Several long consonant runs in separate words, never a single surname or field code.
    || (text.length >= 45 && /^[a-z .]+$/.test(text) && text.split(' ').filter(word => /[bcdfghjklmnpqrstvwxz]{7}/.test(word)).length >= 3)
    || /^ME[A-Z]{4,}[0-9]{4,}MA[A-Z]{4,}$/.test(body)
}

export function spamMessage(message: string): boolean {
  const body = normalized(message)
  return campaign(body)
    || /<\s*(?:a\b|script\b|img\b)|\[url[=\]]/i.test(body)
    || (link.test(body) && promotion.test(body))
    || (body.match(/https?:\/\//gi)?.length ?? 0) >= 3
}

export function publicFormSpam(get: (key: string) => unknown): boolean {
  return checkSubmissionSpam({ honeypot: get('website'), names: [normalized(get('name')), normalized(get('farm_name'))] }) !== null
    || link.test(normalized(get('source')))
    || link.test(normalized(get('email')))
}

export function enquirySpam(get: (key: string) => unknown): boolean {
  const name = normalized(get('name'))
  const farm = normalized(get('farm_name'))
  const message = normalized(get('message'))
  if (publicFormSpam(get) || link.test(name) || link.test(farm) || spamMessage(message))
    return true

  if (!message && name.toLowerCase() === 'test user' && farm.toLowerCase() === 'test company')
    return true

  // Autocomplete bots copy a generated handle into every free-text field.
  // A family farm can legitimately share its owner's name.
  return name.length >= 6 && name.toLowerCase() === farm.toLowerCase()
    && (message.toLowerCase() === name.toLowerCase()
      || (/^[A-Z][a-z]+[A-Z][a-z]{3,}$/.test(name) && !message && !get('hectares') && !get('segment')))
}
