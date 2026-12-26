import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { defineCommand, log } from '@stacksjs/cli'
import { auditTranslations } from '@stacksjs/i18n'

export interface I18nAuditReport {
  locales: string[]
  baseKeyCount: number
  missingByLocale: Record<string, string[]>
  extraByLocale: Record<string, string[]>
  placeholderMismatches: Array<{ locale: string, key: string }>
  /** English keys nothing in the app reads. */
  unusedKeys: string[]
  clean: boolean
}

const SOURCE_DIRS = ['app', 'config', 'public', 'resources', 'routes']
const SOURCE_FILE = /\.(?:stx|ts|js)$/

function* sourceFiles(dir: string): Generator<string> {
  let names: string[]
  try { names = readdirSync(dir) }
  catch { return }
  for (const name of names) {
    if (name === 'node_modules' || name === 'translations')
      continue
    const path = join(dir, name)
    if (statSync(path).isDirectory())
      yield* sourceFiles(path)
    else if (SOURCE_FILE.test(name))
      yield path
  }
}

function flattenKeys(value: unknown, prefix = ''): string[] {
  if (!value || typeof value !== 'object')
    return [prefix.slice(0, -1)]
  return Object.entries(value as Record<string, unknown>).flatMap(([key, child]) => flattenKeys(child, `${prefix}${key}.`))
}

/**
 * The English keys that no template, action or command reads. A key counts as
 * read when it appears as a `{t:key}` token, when a token builds it from a
 * literal prefix (`{t:features.{{ slug }}.name}`, `{t:groups.${segment}}`),
 * when code reads its whole namespace (`localisedCopy(locale).features`), or
 * when code reads it as a property of its namespace (`t.home!.bentoTitle`,
 * `i18n.native.fleet.title`). A chain that stops at a group of keys
 * (`i18n.native.severity[level]`) reads every key in the group.
 */
export function unusedTranslationKeys(rootDir = process.cwd()): string[] {
  const english = JSON.parse(readFileSync(join(rootDir, 'resources/translations/en.json'), 'utf8')) as Record<string, unknown>
  const namespaces = Object.keys(english)
  const chains = new Set<string>()
  const prefixes = new Set<string>()
  const wholeNamespaces = new Set<string>()
  const namespaceAccess = new RegExp(`\\.(${namespaces.join('|')})!?((?:\\.[A-Za-z_$][\\w$]*!?)+)`, 'g')
  const wholeNamespace = new RegExp(`\\)\\.(${namespaces.join('|')})\\b(?!!?\\.)`, 'g')

  // This file's own comments quote example tokens; they read nothing.
  const self = join(rootDir, 'app/Commands/I18nAudit.ts')
  for (const dir of SOURCE_DIRS) {
    for (const file of sourceFiles(join(rootDir, dir))) {
      if (file === self)
        continue
      const text = readFileSync(file, 'utf8')
      for (const match of text.matchAll(/\{t!?:([\w.-]+)(\}|\$\{|\{\{)/g)) {
        if (match[2] === '}')
          chains.add(match[1]!)
        else
          prefixes.add(match[1]!)
      }
      for (const match of text.matchAll(namespaceAccess))
        chains.add(`${match[1]}${match[2]!.replace(/!/g, '')}`)
      for (const match of text.matchAll(wholeNamespace))
        wholeNamespaces.add(match[1]!)
    }
  }

  return flattenKeys(english).filter((key) => {
    if (wholeNamespaces.has(key.split('.')[0]!))
      return false
    // The key itself, a property of its string (`.length`), or a group it sits in.
    if (chains.has(key))
      return false
    for (const chain of chains) {
      if (chain.startsWith(`${key}.`) || key.startsWith(`${chain}.`))
        return false
    }
    for (const prefix of prefixes) {
      if (key.startsWith(prefix))
        return false
    }
    return true
  })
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

  const unusedKeys = unusedTranslationKeys(rootDir)

  const clean = Object.values(missingByLocale).every(arr => arr.length === 0)
    && Object.values(extraByLocale).every(arr => arr.length === 0)
    && placeholderMismatches.length === 0
    && unusedKeys.length === 0

  return { locales, baseKeyCount: core.totalBaseKeys, missingByLocale, extraByLocale, placeholderMismatches, unusedKeys, clean }
}

export default defineCommand({
  name: 'i18n:audit',
  description: 'Audit EN/DE/NL translation key parity, interpolation placeholders and unused keys',

  async handle() {
    const report = auditProjectTranslations()
    if (report.clean) {
      log.success(`[i18n:audit] All ${report.baseKeyCount} keys match cleanly across ${report.locales.join(', ')}.`)
    }
    else {
      log.warn(`[i18n:audit] Drift found: missing=${JSON.stringify(report.missingByLocale)}, extra=${JSON.stringify(report.extraByLocale)}, placeholders=${report.placeholderMismatches.length}, unused=${JSON.stringify(report.unusedKeys)}`)
      process.exitCode = 1
    }
    await log.flush()
  },
})
