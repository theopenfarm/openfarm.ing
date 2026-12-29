/** Use the first and last part of the display name, without an external avatar lookup. */
export function initials(name: string, email: string): string {
  const parts = (name.trim() || email.split('@')[0] || '?').split(/\s+/)
  const letters = parts.length > 1 ? [parts[0]!, parts.at(-1)!] : parts
  return letters.map(part => Array.from(part)[0]).join('').toUpperCase()
}
