import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import process from 'node:process'
import { defineCommand, log } from '@stacksjs/cli'
import commands from '../Commands'
import { features } from '../Support/content/features'
import { useCaseSegments, useCases } from '../Support/content/use-cases'

/**
 * Programmatic Documentation Wholeness & Accuracy Auditor (`buddy docs:audit`).
 *
 * Verifies 1:1 sync between the codebase and `docs/`:
 * - Every command in `app/Commands.ts` is documented in `docs/guide/commands.md`
 * - Every model in `app/Models/` is documented in `docs/guide/architecture.md`
 * - Every job in `app/Jobs/` is documented in `docs/guide/architecture.md`
 * - Every sidebar/nav link in `config/docs.ts` and internal link in `docs/**\/*.md` resolves
 * - Zero orphan `.md` guides under `docs/guide/`
 * - Capability counts in `docs/guide/introduction.md` match `app/Support/content/features.ts`
 * - Every other place that states how many capabilities, use cases, segments
 *   or models there are (README, docs home, architecture, sidebar comment,
 *   the home page copy) states the current number
 * - Every capability has its page at `docs/features/<slug>.md` and a sidebar
 *   link, every use case has its `## <name>` section on its segment's page,
 *   and no capability page exists for a slug the catalog no longer has
 * - Zero em-dashes or separator en-dashes across all `docs/**\/*.md`
 */

export interface DocsAuditReport {
  passed: boolean
  markdownFilesChecked: number
  commandsChecked: number
  modelsChecked: number
  jobsChecked: number
  missingCommands: string[]
  missingModels: string[]
  missingJobs: string[]
  orphanGuides: string[]
  brokenLinks: string[]
  emDashFiles: string[]
  accuracyMismatches: string[]
  /** Capabilities and use cases without their page, section or sidebar link, and pages with no catalog entry. */
  catalogPageGaps: string[]
}

const ONES = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen']
const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety']

/** English words for 0..99, as prose writes counts: `twenty-one`. */
export function countWord(n: number): string {
  if (!Number.isInteger(n) || n < 0 || n > 99)
    throw new RangeError(`countWord takes 0..99, got ${n}`)
  if (n < 20)
    return ONES[n]!
  const tens = TENS[Math.floor(n / 10)]!
  return n % 10 === 0 ? tens : `${tens}-${ONES[n % 10]}`
}

const capitalise = (word: string): string => word.charAt(0).toUpperCase() + word.slice(1)

/** Text with line breaks, comment gutters and runs of spaces folded to one space. */
const flat = (text: string): string => text.replace(/\s*\n\s*(?:\*\s+)?/g, ' ').replace(/[ \t]+/g, ' ')

const APP_ROUTE_PREFIXES = [
  '/screenshots/',
  '/images/',
  '/api',
  '/dashboard',
  '/playground',
  '/rescue',
  '/account',
  '/two-factor',
  '/field-report',
  '/contact',
  '/login',
  '/register',
  '/.well-known',
]

function walkMarkdown(dir: string): string[] {
  const out: string[] = []
  for (const name of readdirSync(dir)) {
    if (name === 'public') continue
    const full = join(dir, name)
    if (statSync(full).isDirectory()) out.push(...walkMarkdown(full))
    else if (full.endsWith('.md')) out.push(full)
  }
  return out.sort()
}

function linkResolves(rootDir: string, target: string): boolean {
  if (APP_ROUTE_PREFIXES.some(p => target === p || target.startsWith(p))) return true
  const mdDirect = target.endsWith('/') ? join(rootDir, 'docs', target, 'index.md') : join(rootDir, 'docs', `${target}.md`)
  const mdIndex = join(rootDir, 'docs', target, 'index.md')
  const staticPublic = join(rootDir, 'docs', 'public', target)
  return existsSync(mdDirect) || existsSync(mdIndex) || existsSync(staticPublic)
}

export function runDocsCompletenessAudit(rootDir = process.cwd()): DocsAuditReport {
  const docsDir = resolve(rootDir, 'docs')
  const mdFiles = walkMarkdown(docsDir)

  const commandsDoc = readFileSync(join(docsDir, 'guide/commands.md'), 'utf8')
  const archDoc = readFileSync(join(docsDir, 'guide/architecture.md'), 'utf8')
  const introDoc = readFileSync(join(docsDir, 'guide/introduction.md'), 'utf8')
  const docsConfig = readFileSync(resolve(rootDir, 'config/docs.ts'), 'utf8')

  const commandNames = Object.keys(commands)
  const missingCommands = commandNames.filter(c => !commandsDoc.includes(c))

  const modelFiles = readdirSync(resolve(rootDir, 'app/Models'))
    .filter(f => f.endsWith('.ts'))
    .map(f => f.replace(/\.ts$/, ''))
    .sort()
  const missingModels = modelFiles.filter(m => !archDoc.includes(`\`${m}\``))

  const jobFiles = readdirSync(resolve(rootDir, 'app/Jobs'))
    .filter(f => f.endsWith('.ts'))
    .map(f => f.replace(/\.ts$/, ''))
    .sort()
  const missingJobs = jobFiles.filter(j => !archDoc.includes(`\`${j}\``))

  const guideFiles = readdirSync(join(docsDir, 'guide'))
    .filter(f => f.endsWith('.md'))
    .map(f => `/guide/${f.replace(/\.md$/, '')}`)
    .sort()
  const orphanGuides = guideFiles.filter(g => !docsConfig.includes(`'${g}'`) && !docsConfig.includes(`"${g}"`))

  const brokenLinks: string[] = []
  for (const m of docsConfig.matchAll(/link:\s*['"](\/[^'"]+)['"]/g)) {
    const target = m[1]!
    if (!linkResolves(rootDir, target)) {
      brokenLinks.push(`config/docs.ts -> ${target}`)
    }
  }

  const emDashFiles: string[] = []
  for (const file of mdFiles) {
    const content = readFileSync(file, 'utf8')
    const rel = file.slice(rootDir.length + 1)
    if (content.includes('\u2014') || / \u2013 /.test(content)) {
      emDashFiles.push(rel)
    }
    for (const m of content.matchAll(/\]\((\/[^)#\s]+)(?:#[^)]+)?\)/g)) {
      const target = m[1]!
      if (!linkResolves(rootDir, target)) {
        brokenLinks.push(`${rel} -> ${target}`)
      }
    }
  }

  const counts = { detect: 0, act: 0, operate: 0 }
  for (const f of features) {
    if (f.category === 'detect' || f.category === 'act' || f.category === 'operate') {
      counts[f.category] += 1
    }
  }
  const accuracyMismatches: string[] = []
  if (!introDoc.includes(`[${counts.detect} capabilities](/features/#detect)`)) {
    accuracyMismatches.push(`docs/guide/introduction.md Detect count does not match features.ts (${counts.detect})`)
  }
  if (!introDoc.includes(`[${counts.act} capabilities](/features/#act)`)) {
    accuracyMismatches.push(`docs/guide/introduction.md Act count does not match features.ts (${counts.act})`)
  }
  if (!introDoc.includes(`[${counts.operate} capabilities](/features/#operate)`)) {
    accuracyMismatches.push(`docs/guide/introduction.md Operate count does not match features.ts (${counts.operate})`)
  }

  // Every other statement of how big the catalog is. Each phrase is what the
  // file says today with the live number in it, so a capability added to
  // features.ts fails here until the copy that counts them is updated too.
  const capabilityCount = features.length
  const useCaseCount = useCases.length
  const segmentCount = Object.keys(useCaseSegments).length
  const modelCount = modelFiles.length
  const countStatements: Array<[string, string, string]> = [
    ['README.md', flat(readFileSync(resolve(rootDir, 'README.md'), 'utf8')), `all ${capabilityCount} capabilities and ${useCaseCount} use cases`],
    ['README.md', flat(readFileSync(resolve(rootDir, 'README.md'), 'utf8')), `${capabilityCount} capabilities, ${useCaseCount} use cases`],
    ['README.md', flat(readFileSync(resolve(rootDir, 'README.md'), 'utf8')), `${capitalise(countWord(modelCount))} models`],
    ['config/docs.ts', flat(docsConfig), `${capabilityCount} capabilities, ${useCaseCount} use cases across ${segmentCount} segments`],
    ['docs/index.md', readFileSync(join(docsDir, 'index.md'), 'utf8'), `title: ${capabilityCount} capabilities`],
    ['docs/index.md', readFileSync(join(docsDir, 'index.md'), 'utf8'), `title: ${useCaseCount} use cases`],
    ['docs/guide/architecture.md', archDoc, `${capabilityCount} capabilities, ${useCaseCount} use cases`],
    ['docs/guide/architecture.md', archDoc, `${capitalise(countWord(modelCount))} models`],
    ['docs/features/index.md', flat(readFileSync(join(docsDir, 'features/index.md'), 'utf8')), `${capitalise(countWord(capabilityCount))} capabilities`],
    ['docs/use-cases/index.md', flat(readFileSync(join(docsDir, 'use-cases/index.md'), 'utf8')), `${capitalise(countWord(useCaseCount))} operations in ${countWord(segmentCount)} segments`],
  ]
  for (const [where, text, phrase] of countStatements) {
    if (!text.includes(phrase))
      accuracyMismatches.push(`${where} does not say "${phrase}"`)
  }
  // The home page's counts are filled from the catalog when it renders, so a
  // translation must keep the placeholder rather than write the number out.
  for (const locale of ['en', 'de', 'nl']) {
    const home = (JSON.parse(readFileSync(resolve(rootDir, `resources/translations/${locale}.json`), 'utf8')) as { home: Record<string, string | undefined> }).home
    for (const key of ['bentoTitle', 'payloadCaption']) {
      if (!(home[key] ?? '').includes('{count}'))
        accuracyMismatches.push(`resources/translations/${locale}.json home.${key} does not take its count from the catalog ({count})`)
    }
  }

  // One page per capability, one section per use case on its segment's page,
  // each reachable from the sidebar, and no page left behind by a removed slug.
  const catalogPageGaps: string[] = []
  const slugs = new Set(features.map(f => f.slug))
  for (const feature of features) {
    if (!existsSync(join(docsDir, 'features', `${feature.slug}.md`)))
      catalogPageGaps.push(`docs/features/${feature.slug}.md is missing`)
    if (!docsConfig.includes(`link: '/features/${feature.slug}'`))
      catalogPageGaps.push(`config/docs.ts has no sidebar link to /features/${feature.slug}`)
  }
  for (const page of readdirSync(join(docsDir, 'features'))) {
    const slug = page.replace(/\.md$/, '')
    if (page.endsWith('.md') && slug !== 'index' && !slugs.has(slug))
      catalogPageGaps.push(`docs/features/${page} documents "${slug}", which is not in the catalog`)
  }
  for (const [segment, { label }] of Object.entries(useCaseSegments)) {
    const link = docsConfig.match(new RegExp(`text: '${label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}', link: '(/use-cases/[^']+)'`))?.[1]
    const page = link ? join(docsDir, `${link}.md`) : ''
    if (!link || !existsSync(page)) {
      catalogPageGaps.push(`config/docs.ts has no sidebar page for the ${label} segment`)
      continue
    }
    const text = readFileSync(page, 'utf8')
    for (const useCase of useCases.filter(u => u.segment === segment)) {
      if (!text.includes(`\n## ${useCase.name}\n`))
        catalogPageGaps.push(`docs${link}.md has no "## ${useCase.name}" section for ${useCase.slug}`)
    }
  }

  const passed = missingCommands.length === 0
    && missingModels.length === 0
    && missingJobs.length === 0
    && orphanGuides.length === 0
    && brokenLinks.length === 0
    && emDashFiles.length === 0
    && accuracyMismatches.length === 0
    && catalogPageGaps.length === 0

  return {
    passed,
    markdownFilesChecked: mdFiles.length,
    commandsChecked: commandNames.length,
    modelsChecked: modelFiles.length,
    jobsChecked: jobFiles.length,
    missingCommands,
    missingModels,
    missingJobs,
    orphanGuides,
    brokenLinks,
    emDashFiles,
    accuracyMismatches,
    catalogPageGaps,
  }
}

export default defineCommand({
  name: 'docs:audit',
  description: 'Audit documentation completeness and accuracy across commands, models, jobs, links, capability counts, and copy hygiene',

  async handle() {
    const report = runDocsCompletenessAudit()
    log.info(`[docs:audit] files=${report.markdownFilesChecked} commands=${report.commandsChecked} models=${report.modelsChecked} jobs=${report.jobsChecked} passed=${report.passed}`)
    if (!report.passed) {
      if (report.missingCommands.length) log.warn(`  missingCommands: ${report.missingCommands.join(', ')}`)
      if (report.missingModels.length) log.warn(`  missingModels: ${report.missingModels.join(', ')}`)
      if (report.missingJobs.length) log.warn(`  missingJobs: ${report.missingJobs.join(', ')}`)
      if (report.orphanGuides.length) log.warn(`  orphanGuides: ${report.orphanGuides.join(', ')}`)
      if (report.brokenLinks.length) log.warn(`  brokenLinks: ${report.brokenLinks.join(', ')}`)
      if (report.emDashFiles.length) log.warn(`  emDashFiles: ${report.emDashFiles.join(', ')}`)
      if (report.accuracyMismatches.length) log.warn(`  accuracyMismatches: ${report.accuracyMismatches.join('; ')}`)
      if (report.catalogPageGaps.length) log.warn(`  catalogPageGaps: ${report.catalogPageGaps.join('; ')}`)
      process.exitCode = 1
    }
    await log.flush()
  },
})
