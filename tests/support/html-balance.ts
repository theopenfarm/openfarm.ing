/** Elements that never have a closing tag. */
const VOID_ELEMENTS = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr'])

/** Everything that may hold a `<` which is not a tag of the page. */
const OPAQUE = /<!--[\s\S]*?-->|<!doctype[^>]*>|<(script|style|textarea|title)\b(?:"[^"]*"|'[^']*'|[^'">])*>[\s\S]*?<\/\1>/gi
const TAG = /<(\/?)([a-z][\w-]*)((?:"[^"]*"|'[^']*'|[^'">])*)>/gi

/**
 * Closing tags that close nothing, and elements left open.
 *
 * A browser repairs both silently, by moving everything that follows out of
 * the element it was written in, so a page with one stray `</div>` still
 * "renders" and only looks broken. Empty when every tag has its partner.
 */
export function unbalancedTags(html: string): string[] {
  const text = html.replace(OPAQUE, match => match.replace(/[^\n]/g, ' '))
  const open: { name: string, line: number }[] = []
  const problems: string[] = []
  let line = 1
  let at = 0
  for (const match of text.matchAll(TAG)) {
    line += text.slice(at, match.index).split('\n').length - 1
    at = match.index
    const name = match[2]!.toLowerCase()
    if (VOID_ELEMENTS.has(name) || match[3]!.endsWith('/'))
      continue
    if (!match[1]) {
      open.push({ name, line })
      continue
    }
    if (open.at(-1)?.name === name)
      open.pop()
    else
      problems.push(`line ${line}: </${name}> closes nothing (open: ${open.at(-1) ? `<${open.at(-1)!.name}> from line ${open.at(-1)!.line}` : 'no element'})`)
  }
  return [...problems, ...open.map(tag => `line ${tag.line}: <${tag.name}> is never closed`)]
}
