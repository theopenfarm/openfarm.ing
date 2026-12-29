/** What the administrators' lists share: a search box and numbered pages. */

/** Matches anywhere, taking `%` and `_` as they were typed. Used with `ESCAPE '\'`. */
export function likePattern(search: string): string {
  return `%${search.trim().slice(0, 100).replace(/[\\%_]/g, match => `\\${match}`)}%`
}

/** The page asked for, kept between the first and the last one there is. */
export function pageOf(total: number, page: number, perPage: number): { total: number, current: number, pages: number, offset: number } {
  const pages = Math.max(1, Math.ceil(total / perPage))
  const current = Math.min(pages, Math.max(1, Number.isSafeInteger(page) ? page : 1))
  return { total, current, pages, offset: (current - 1) * perPage }
}

/** The address of a list with these choices; empty ones and the first page are left out. */
export function listHref(path: string, choices: Record<string, string | number | null | undefined>): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(choices)) {
    if (value && !(key === 'page' && value === 1))
      params.set(key, String(value))
  }
  const query = params.toString()
  return query ? `${path}?${query}` : path
}
