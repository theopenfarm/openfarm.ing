import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { defineCommand, log } from '@stacksjs/cli'

export interface I18nAuditReport {
  locales: string[]
  baseKeyCount: number
  missingByLocale: Record<string, string[]>
  extraByLocale: Record<string, string[]>
  placeholderMismatches: Array<{ locale: string, key: string }>
  clean: boolean
}

function flattenKeys(obj: Record<string, unknown>, prefix = ''): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(obj)) {
    const path = prefix ? `${prefix}.${k}` : k
    if (v && typeof v === 'object' && !Array.isArray(v))
      Object.assign(out, flattenKeys(v as Record<string, unknown>, path))
    else
      out[path] = String(v ?? '')
  }
  return out
}

function placeholders(str: string): string {
  const matches = str.match(/\{[a-zA-Z0-9_]+\}/g) ?? []
  return [...new Set(matches)].sort().join(',')
}

function discoverProjectLocales(rootDir: string): string[] {
  const dir = join(rootDir, 'resources/translations')
  const discovered = existsSync(dir)
    ? readdirSync(dir)
        .filter(name => /^[a-z]{2}(?:-[A-Z]{2})?\.json$/.test(name))
        .map(name => name.replace(/\.json$/, ''))
        .sort()
    : []
  if (discovered.length === 0)
    return ['en', 'de', 'nl']
  const ordered = discovered.includes('en') ? ['en', ...discovered.filter(l => l !== 'en')] : discovered
  return ordered
}

export function auditProjectTranslations(rootDir = process.cwd()): I18nAuditReport {
  const locales = discoverProjectLocales(rootDir)
  const maps: Record<string, Record<string, string>> = {}
  for (const loc of locales) {
    const file = join(rootDir, 'resources/translations', `${loc}.json`)
    maps[loc] = existsSync(file) ? flattenKeys(JSON.parse(readFileSync(file, 'utf8'))) : {}
  }

  const base = maps.en ?? {}
  const baseKeys = Object.keys(base)
  const missingByLocale: Record<string, string[]> = {}
  const extraByLocale: Record<string, string[]> = {}
  const placeholderMismatches: Array<{ locale: string, key: string }> = []

  for (const loc of locales.filter(l => l !== 'en')) {
    const cur = maps[loc] ?? {}
    missingByLocale[loc] = baseKeys.filter(k => !(k in cur))
    extraByLocale[loc] = Object.keys(cur).filter(k => !(k in base))
    for (const k of baseKeys) {
      if (k in cur && placeholders(base[k] ?? '') !== placeholders(cur[k] ?? ''))
        placeholderMismatches.push({ locale: loc, key: k })
    }
  }

  const clean = Object.values(missingByLocale).every(arr => arr.length === 0)
    && Object.values(extraByLocale).every(arr => arr.length === 0)
    && placeholderMismatches.length === 0

  return { locales, baseKeyCount: baseKeys.length, missingByLocale, extraByLocale, placeholderMismatches, clean }
}

export default defineCommand({
  name: 'i18n:audit',
  description: 'Audit EN/DE/NL translation key parity and interpolation placeholder consistency',

  async handle() {
    const report = auditProjectTranslations()
    if (report.clean) {
      log.success(`[i18n:audit] All ${report.baseKeyCount} keys match cleanly across ${report.locales.join(', ')}.`)
    }
    else {
      log.warn(`[i18n:audit] Drift found: missing=${JSON.stringify(report.missingByLocale)}, extra=${JSON.stringify(report.extraByLocale)}, placeholders=${report.placeholderMismatches.length}`)
      process.exitCode = 1
    }
    await log.flush()
  },
})
