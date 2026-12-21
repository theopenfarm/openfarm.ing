/**
 * Keep public/.well-known/security.txt from expiring.
 *
 * RFC 9116 wants an Expires date less than a year out, and the test suite
 * refuses a file past it, which would stop every deploy on that day. The
 * scheduled security-txt workflow runs this monthly: once the date is within
 * RENEW_WITHIN_DAYS it moves it to a year from now and the workflow opens a
 * pull request, so the renewal is reviewed and lands weeks before the date.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

export const RENEW_WITHIN_DAYS = 60
const DAY_MS = 86_400_000

/** The Expires time in the file, or null when it has none or it does not parse. */
export function securityTxtExpiry(contents: string): Date | null {
  const match = /^Expires:\s*(.+)$/im.exec(contents)
  const ms = match ? Date.parse(match[1]!.trim()) : Number.NaN
  return Number.isFinite(ms) ? new Date(ms) : null
}

/**
 * The file with Expires moved to the last second of the day a year from
 * `now`, or null when it still has more than RENEW_WITHIN_DAYS to run.
 */
export function renewedSecurityTxt(contents: string, now: Date): string | null {
  const expiry = securityTxtExpiry(contents)
  if (!expiry)
    throw new Error('security.txt has no Expires line that parses')
  if (expiry.getTime() - now.getTime() > RENEW_WITHIN_DAYS * DAY_MS)
    return null
  const next = new Date(now.getTime() + 365 * DAY_MS)
  const stamp = `${next.toISOString().slice(0, 10)}T23:59:59Z`
  return contents.replace(/^Expires:.*$/im, `Expires: ${stamp}`)
}

if (import.meta.main) {
  const path = resolve(import.meta.dir, '..', '..', 'public/.well-known/security.txt')
  const renewed = renewedSecurityTxt(readFileSync(path, 'utf8'), new Date())
  if (renewed === null) {
    console.log(`security.txt expires ${securityTxtExpiry(readFileSync(path, 'utf8'))!.toISOString()}; nothing to renew.`)
  }
  else {
    writeFileSync(path, renewed)
    console.log(`security.txt renewed: ${securityTxtExpiry(renewed)!.toISOString()}`)
  }
}
