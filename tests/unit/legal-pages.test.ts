import type { Operator } from '../../app/Support/content/operator'
import { describe, expect, it } from 'bun:test'
import { join } from 'node:path'
import process from 'node:process'
import { runBoundedProcess } from '@stacksjs/cli/process'
import { OPERATOR } from '../../app/Support/content/operator'
import { operatorForPage, privacyNoticeDate } from '../../app/Support/legal'

const european: Operator = {
  name: 'Beispiel GmbH',
  representedBy: ['A. Muster', 'B. Muster'],
  address: { street: 'Feldweg 1', postalCode: '01234', city: 'Dresden', country: 'DE' },
  email: 'info@example.test',
  phone: '+49 (351) 123 45-6',
  register: { court: 'Amtsgericht Dresden', number: 'HRB 1' },
  vatId: 'DE000000000',
  dataProtection: { name: 'C. Muster', email: 'privacy@example.test' },
  supervisoryAuthority: { name: 'Sächsische Datenschutzbeauftragte', url: 'https://www.datenschutz.sachsen.de' },
}

const PROVIDER_ENV = ['APP_ENV', 'ANALYTICSHQ_SITE_ID', 'LOGHQ_KEY', 'BUGHQ_KEY', 'BUGHQ_DSN', 'COMMSHQ_KEY']

/**
 * The providers the privacy notice names, as a fresh server process with this
 * environment sees them: the config files read the environment once, when they
 * are first imported, so each case needs its own process.
 */
async function providersWith(env: Record<string, string>): Promise<Record<string, boolean>> {
  const base = Object.fromEntries(Object.entries(process.env).filter(([key]) => !PROVIDER_ENV.includes(key)))
  const script = `
    const { activeProviders } = await import(${JSON.stringify(join(process.cwd(), 'app/Support/legal.ts'))})
    process.stdout.write('\\n' + JSON.stringify(activeProviders()))
  `
  const result = await runBoundedProcess([process.execPath, '--no-install', '--no-env-file', '-e', script], {
    cwd: process.cwd(),
    env: { ...base, ...env },
    timeoutMs: 60_000,
    stdoutBytes: 65_536,
    stderrBytes: 262_144,
    label: 'privacy notice providers',
  })
  expect(result.exitCode, result.stderr).toBe(0)
  return JSON.parse(result.stdout.trim().split('\n').at(-1)!)
}

describe('legal pages', () => {
  it('names the real operator, with a US address written the US way', () => {
    const page = operatorForPage('en')
    expect(page.name).toBe(OPERATOR.name)
    expect(page.addressLines).toEqual(['12665 Village Ln #2306', 'Playa Vista, CA 90094', 'United States'])
    expect(page.representedBy).toBe('Chris Breuer')
    expect(page.email).toBe('hello@openfarm.ing')
  })

  it('writes the country in the reader\'s language', () => {
    expect(operatorForPage('de').addressLines.at(-1)).toBe('Vereinigte Staaten')
    expect(operatorForPage('nl').addressLines.at(-1)).toBe('Verenigde Staten')
  })

  it('points complaints at every EU authority when the operator has no lead authority', () => {
    expect(OPERATOR.supervisoryAuthority).toBeUndefined()
    expect(operatorForPage('en').supervisoryAuthority).toBeNull()
  })

  it('writes a European address postcode first and keeps every optional detail', () => {
    const page = operatorForPage('de', european)
    expect(page.addressLines).toEqual(['Feldweg 1', '01234 Dresden', 'Deutschland'])
    expect(page.representedBy).toBe('A. Muster, B. Muster')
    expect(page.phoneHref).toBe('+49351123456')
    expect(page.dataProtection).toEqual({ name: 'C. Muster', email: 'privacy@example.test' })
    expect(page.supervisoryAuthority?.name).toBe('Sächsische Datenschutzbeauftragte')
  })

  it('falls back to the operator\'s address for data protection questions', () => {
    // eslint-disable-next-line unused-imports/no-unused-vars
    const { dataProtection, ...rest } = european
    expect(operatorForPage('en', rest).dataProtection).toEqual({ name: null, email: 'info@example.test' })
  })

  it('shows an EU representative with their own address', () => {
    const withRepresentative: Operator = {
      ...OPERATOR,
      euRepresentative: { name: 'Rep B.V.', address: { street: 'Dam 1', postalCode: '1012 JS', city: 'Amsterdam', country: 'NL' }, email: 'rep@example.test' },
    }
    expect(operatorForPage('nl', withRepresentative).euRepresentative).toEqual({
      name: 'Rep B.V.',
      addressLines: ['Dam 1', '1012 JS Amsterdam', 'Nederland'],
      email: 'rep@example.test',
    })
  })

  it('dates the privacy notice the way each language writes a date', () => {
    expect(privacyNoticeDate('en', '2026-12-20')).toBe('20 December 2026')
    expect(privacyNoticeDate('de', '2026-12-20')).toBe('20. Dezember 2026')
    expect(privacyNoticeDate('nl', '2026-12-20')).toBe('20 december 2026')
  })

  it('names an outside service only while the site sends it data', async () => {
    const keys = { ANALYTICSHQ_SITE_ID: 'site', LOGHQ_KEY: 'k', BUGHQ_KEY: 'k', COMMSHQ_KEY: 'k' }
    expect(await providersWith({ APP_ENV: 'production', ...keys })).toEqual({ analytics: true, logs: true, errors: true, mailingList: true })
    expect(await providersWith({ APP_ENV: 'production' })).toEqual({ analytics: false, logs: false, errors: false, mailingList: false })
    expect(await providersWith({ APP_ENV: 'local', ...keys })).toEqual({ analytics: false, logs: false, errors: false, mailingList: false })
  }, 120_000)
})
