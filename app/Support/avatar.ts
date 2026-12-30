/** Use the first and last part of the display name, without an external avatar lookup. A note such as "(Demo)" is no name. */
export function initials(name: string, email: string): string {
  const named = name.trim().split(/\s+/).filter(part => /^\p{L}/u.test(part))
  const parts = named.length > 0 ? named : [name.trim() || email.split('@')[0] || '?']
  const letters = parts.length > 1 ? [parts[0]!, parts.at(-1)!] : parts
  return letters.map(part => Array.from(part)[0]).join('').toUpperCase()
}
