/**
 * Search results show about 60 characters of a title and 160 of a
 * description, and cut the rest mid-word. Authored page copy is written to
 * fit (a test holds it there); text that comes from the catalog or a scenario
 * goes through `metaDescription`, which keeps whole sentences.
 */
export const META_TITLE_MAX = 60
export const META_DESCRIPTION_MAX = 160

const SITE_SUFFIX = ' - Open Farming'

/**
 * A page title for a subject that comes from data (a scenario, a capability):
 * the subject with the site name after it when both fit, else the subject on
 * its own, which search results follow with the site name anyway.
 */
export function metaTitle(subject: string, max = META_TITLE_MAX): string {
  const trimmed = subject.replace(/\s+/g, ' ').trim()
  return trimmed.length + SITE_SUFFIX.length <= max ? `${trimmed}${SITE_SUFFIX}` : trimmed
}

/**
 * The leading sentences of `text` that fit in `max` characters. When even the
 * first sentence is too long, it is cut at the last whole word and ends in an
 * ellipsis.
 */
export function metaDescription(text: string, max = META_DESCRIPTION_MAX): string {
  const normalized = text.replace(/\s+/g, ' ').trim()
  if (normalized.length <= max)
    return normalized

  let fitted = ''
  for (const sentence of sentences(normalized)) {
    const next = fitted ? `${fitted} ${sentence}` : sentence
    if (next.length > max)
      break
    fitted = next
  }
  if (fitted)
    return fitted

  const cut = normalized.slice(0, max - 1)
  const lastSpace = cut.lastIndexOf(' ')
  return `${(lastSpace > 0 ? cut.slice(0, lastSpace) : cut).replace(/[\s,;:.]+$/, '')}…`
}

/**
 * Splits after a full stop, question or exclamation mark followed by a space,
 * but not after an abbreviation such as "z. B." or "ca.": the word before the
 * mark must have three or more letters, or end in a digit or a bracket. Nor
 * before a number, which follows a reference such as "Art. 17" or "No. 5".
 */
function sentences(text: string): string[] {
  const parts: string[] = []
  let start = 0
  for (let i = 0; i < text.length - 1; i++) {
    if (!'.!?'.includes(text[i]!) || text[i + 1] !== ' ' || /\d/.test(text[i + 2] ?? ''))
      continue
    const word = text.slice(text.lastIndexOf(' ', i - 1) + 1, i)
    if (!/(?:\p{L}{3,}|[\d)\]])$/u.test(word))
      continue
    parts.push(text.slice(start, i + 1))
    start = i + 2
  }
  parts.push(text.slice(start))
  return parts
}
