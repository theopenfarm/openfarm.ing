import { checkSubmissionSpam } from '@stacksjs/forms/spam'

/** Screen untrusted public form fields before persistence, mail or CRM sync. */
function normalized(value: unknown): string {
  return String(value ?? '').slice(0, 8192).normalize('NFKC').replace(/\p{Cf}/gu, '').trim()
}

const link = /https?:\/\/|www\.|<\s*(?:a\b|script\b|img\b)|\[url[=\]]/i
const promotion = /\b(?:scam service|buy followers|backlinks?|casino bonus|crypto recovery|guest posts?)\b|\bhs=[a-f\d]{16,}/i

export function spamMessage(message: string): boolean {
  const body = normalized(message)
  return /<\s*(?:a\b|script\b|img\b)|\[url[=\]]/i.test(body)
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

  // Autocomplete bots copy a generated handle into every free-text field.
  // A family farm can legitimately share its owner's name.
  return name.length >= 6 && name.toLowerCase() === farm.toLowerCase()
    && (message.toLowerCase() === name.toLowerCase()
      || (/^[A-Z][a-z]+[A-Z][a-z]{3,}$/.test(name) && !message && !get('hectares') && !get('segment')))
}
