import { join } from 'node:path'
import { defineCommand, log } from '@stacksjs/cli'
import { auditTranslations } from '@stacksjs/i18n'

export interface I18nAuditReport {
  locales: string[]
  baseKeyCount: number
  missingByLocale: Record<string, string[]>
  extraByLocale: Record<string, string[]>
  placeholderMismatches: Array<{ locale: string, key: string }>
  clean: boolean
}

export function auditProjectTranslations(rootDir = process.cwd()): I18nAuditReport {
  const dir = join(rootDir, 'resources/translations')
  const core = auditTranslations(dir, { baseLocale: 'en', ignoreEmpty: true, extensions: ['.json'], recursive: false })
  const locales = core.locales.includes('en')
    ? ['en', ...core.locales.filter(l => l !== 'en').sort()]
    : [...core.locales].sort()

  const missingByLocale: Record<string, string[]> = {}
  const extraByLocale: Record<string, string[]> = {}
  const placeholderMismatches: Array<{ locale: string, key: string }> = []

  for (const loc of locales.filter(l => l !== core.baseLocale)) {
    const entry = core.entries[loc]
    missingByLocale[loc] = entry?.missing ?? []
    extraByLocale[loc] = entry?.extra ?? []
    for (const mismatch of (entry?.placeholderMismatches ?? [])) {
      placeholderMismatches.push({ locale: loc, key: mismatch.key })
    }
  }

  const clean = Object.values(missingByLocale).every(arr => arr.length === 0)
    && Object.values(extraByLocale).every(arr => arr.length === 0)
    && placeholderMismatches.length === 0

  return { locales, baseKeyCount: core.totalBaseKeys, missingByLocale, extraByLocale, placeholderMismatches, clean }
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
