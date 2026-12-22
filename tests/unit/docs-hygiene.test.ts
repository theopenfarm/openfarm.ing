import { describe, expect, it } from 'bun:test'
import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { OPENFARMING_REGULATORY_SUNSETS } from '../../app/Commands/OpsSunsetAudit'
import { META_DESCRIPTION_MAX } from '../../app/Support/page-meta'
import { webManifestDocuments } from '../../app/Support/site-discovery'
import { BUDDY } from '../support/processes'

const ROOT = process.cwd()

// Everything a visitor, farmer or reader of the docs can see: every template,
// every translation, the emails, the docs site, the authored catalog and the
// README. Globbed rather than listed, so a new page is covered the day it lands.
const USER_FACING = [
  'resources/**/*.stx',
  'resources/translations/*.json',
  'resources/emails/**/*',
  'app/Mail/*.ts',
  'app/Support/content/*.ts',
  'docs/**/*.md',
  'README.md',
]

function userFacingFiles(): string[] {
  const files = new Set<string>()
  for (const pattern of USER_FACING) {
    for (const file of new Bun.Glob(pattern).scanSync(ROOT))
      files.add(file)
  }
  return [...files].sort()
}

describe('Docs, UI copy hygiene, and PWA offline safety', () => {
  it('contains zero em-dashes or separator en-dashes in any user-facing view, string, email or doc', () => {
    const files = userFacingFiles()
    expect(files.length).toBeGreaterThan(100)
    for (const rel of files) {
      const content = readFileSync(join(ROOT, rel), 'utf8')
      expect(content.includes('\u2014'), `${rel} must not contain an em-dash`).toBe(false)
      expect(content.includes('\u2013'), `${rel} must not contain a separator en-dash`).toBe(false)
    }
  })

  // Copy is also built in code: herding summaries, incident and webhook
  // messages, the site chrome script. The check reads what the transpiler
  // emits, which keeps every string and drops the comments nobody sees.
  it('puts no em-dash or separator en-dash in a string built in code', () => {
    const transpilers = { ts: new Bun.Transpiler({ loader: 'ts' }), js: new Bun.Transpiler({ loader: 'js' }) }
    const files = new Set<string>()
    for (const pattern of ['app/**/*.ts', 'routes/**/*.ts', 'resources/**/*.ts', 'public/*.js']) {
      for (const file of new Bun.Glob(pattern).scanSync(ROOT))
        files.add(file)
    }
    expect(files.size).toBeGreaterThan(200)
    for (const rel of files) {
      const source = readFileSync(join(ROOT, rel), 'utf8')
      if (!/[\u2013\u2014]/.test(source))
        continue
      const emitted = transpilers[rel.endsWith('.js') ? 'js' : 'ts'].transformSync(source)
      expect(/[\u2013\u2014]/.test(emitted), `${rel} builds a string with an em-dash or en-dash`).toBe(false)
    }
  })

  it('gives every docs page its own description, short enough for a search result', () => {
    const seen = new Map<string, string>()
    for (const file of new Bun.Glob('docs/**/*.md').scanSync({ cwd: ROOT })) {
      const front = /^---\n([\s\S]*?)\n---\n/.exec(readFileSync(join(ROOT, file), 'utf8'))?.[1] ?? ''
      const raw = /^description:\s*(.+)$/m.exec(front)?.[1]?.trim() ?? ''
      const description = raw.startsWith('"') ? JSON.parse(raw) as string : raw
      expect(description.length, `${file} has a description in its front matter`).toBeGreaterThan(30)
      expect(description.length, file).toBeLessThanOrEqual(META_DESCRIPTION_MAX)
      expect(seen.get(description), `${file} repeats the description of ${seen.get(description)}`).toBeUndefined()
      seen.set(description, file)
    }
    expect(seen.size).toBeGreaterThan(60)
  })

  it('describes the app/ folders as they are: every command, model, job and action folder, with the right counts', () => {
    const architecture = readFileSync(join(ROOT, 'docs/guide/architecture.md'), 'utf8')
    const row = (folder: string) => architecture.split('\n').find(line => line.startsWith(`| \`app/${folder}/\` |`)) ?? ''
    // Names in backticks in the row's description cell (the first cell is the folder).
    const named = (line: string) => [...(line.split('|')[2] ?? '').matchAll(/`([^`]+)`/g)].map(match => match[1]!)
    const files = (folder: string) => [...new Bun.Glob('*.ts').scanSync(join(ROOT, 'app', folder))].map(file => file.replace(/\.ts$/, '')).sort()

    const commands = [...readFileSync(join(ROOT, 'app/Commands.ts'), 'utf8').matchAll(/^ {2}'([a-z0-9:-]+)'/gm)].map(match => match[1]!)
    expect(row('Commands')).toContain(`| ${commands.length} registered CLI commands`)
    expect(named(row('Commands')).filter(name => commands.includes(name)).sort()).toEqual([...commands].sort())

    expect(named(row('Models')).filter(name => /^[A-Z]/.test(name)).sort()).toEqual(files('Models'))
    expect(named(row('Jobs')).sort()).toEqual(files('Jobs'))
    const actionFolders = [...new Bun.Glob('*/').scanSync({ cwd: join(ROOT, 'app/Actions'), onlyFiles: false })].map(dir => `${dir.replace(/\/$/, '')}/`).sort()
    expect(named(row('Actions')).sort()).toEqual(actionFolders)
  })

  it('names every test file in the testing guide, and only files that exist', () => {
    const guide = readFileSync(join(ROOT, 'docs/guide/testing.md'), 'utf8')
    const testFiles = [...new Bun.Glob('tests/**/*.test.ts').scanSync(ROOT)].sort()
    expect(testFiles.filter(file => !guide.includes(`\`${file}\``))).toEqual([])
    const named = [...guide.matchAll(/`(tests\/[^`]+\.test\.ts)`/g)].map(match => match[1]!)
    expect(named.filter(file => !testFiles.includes(file))).toEqual([])
  })

  it('lists in .env.example every variable the server code reads', () => {
    const example = readFileSync(join(ROOT, '.env.example'), 'utf8')
    const listed = new Set([...example.matchAll(/^#? ?([A-Z][A-Z0-9_]+)=/gm)].map(match => match[1]!))
    // Set by the runtime or the OS, or read only by the desktop app on a farmer's machine.
    const notConfig = new Set(['NODE_ENV', 'BUN_ENV', 'STACKS_DESKTOP_DATA_DIR'])
    const read = new Set<string>()
    for (const file of new Bun.Glob('{app,cloud}/**/*.ts').scanSync(ROOT)) {
      const source = readFileSync(join(ROOT, file), 'utf8')
      for (const match of source.matchAll(/process\.env\.([A-Z][A-Z0-9_]{2,})|process\.env\[['"]([A-Z][A-Z0-9_]{2,})['"]\]|pemFromEnv\(['"]([A-Z][A-Z0-9_]+)['"]\)|_ENV = '([A-Z][A-Z0-9_]{2,})'/g))
        read.add((match[1] ?? match[2] ?? match[3] ?? match[4])!)
    }
    expect([...read].filter(name => !listed.has(name) && !notConfig.has(name)).sort()).toEqual([])
  })

  it('ships a manifest per language whose shortcuts a new install can open', () => {
    const generated = webManifestDocuments()
    expect(Object.keys(generated).sort()).toEqual(['manifest-de.webmanifest', 'manifest-en.webmanifest', 'manifest-nl.webmanifest', 'manifest.webmanifest'])
    for (const [file, content] of Object.entries(generated))
      expect(readFileSync(join(ROOT, 'public', file), 'utf8'), `public/${file} is stale: run buddy site:discovery`).toBe(content)
    for (const locale of ['en', 'de', 'nl'] as const) {
      const manifest = JSON.parse(generated[`manifest-${locale}.webmanifest`]!) as { name: string, lang: string, start_url: string, shortcuts: Array<{ name: string, url: string }> }
      const prefix = locale === 'en' ? '' : `/${locale}`
      expect(manifest.name).toBe('Open Farming')
      expect(manifest.lang).toBe(locale)
      expect(manifest.start_url).toBe(`${prefix}/`)
      // The farm overview offers sign-in and sign-up itself; no shortcut lands on a console page that needs a holding.
      expect(manifest.shortcuts.map(s => s.url)).toEqual([`${prefix}/dashboard`, `${prefix}/field-report`, `${prefix}/playground/herding`, `${prefix}/playground/security`])
    }
    const layout = readFileSync(join(ROOT, 'resources/views/layouts/site.stx'), 'utf8')
    expect(layout).toContain('<link rel="manifest" href="/manifest-{t:og.lang}.webmanifest">')
  })

  // The Expires date is renewed by .github/workflows/security-txt.yml, which
  // opens a pull request two months before it, so this never trips a deploy.
  it('ships an RFC 9116 compliant /.well-known/security.txt with valid HTTPS canonical and unexpired window', () => {
    const raw = readFileSync(join(ROOT, 'public/.well-known/security.txt'), 'utf8')
    expect(raw).toMatch(/^Contact:\s*(?:mailto:|https:\/\/)/im)
    expect(raw).toMatch(/^Canonical:\s*https:\/\//im)
    const expMatch = /^Expires:\s*(.+)$/im.exec(raw)
    expect(expMatch).not.toBeNull()
    const expMs = Date.parse(expMatch![1]!.trim())
    expect(Number.isFinite(expMs)).toBe(true)
    const daysLeft = (expMs - Date.now()) / 86_400_000
    expect(daysLeft).toBeGreaterThan(0)
    expect(daysLeft).toBeLessThanOrEqual(366)
  })

  it('exits non-zero from docs:audit when the docs have a gap, and says which', () => {
    // The project with its own copy of the docs, so one can be broken.
    const project = mkdtempSync(join(tmpdir(), 'open-farming-docs-audit-'))
    try {
      for (const entry of readdirSync(ROOT).filter(name => name !== 'docs'))
        symlinkSync(join(ROOT, entry), join(project, entry))
      cpSync(join(ROOT, 'docs'), join(project, 'docs'), { recursive: true, filter: path => !path.includes('node_modules') })
      const audit = () => {
        const run = Bun.spawnSync([process.execPath, '--no-install', '--no-env-file', BUDDY, 'docs:audit'], { cwd: project, stdout: 'pipe', stderr: 'pipe', timeout: 60_000 })
        return { exitCode: run.exitCode, output: run.stdout.toString() + run.stderr.toString() }
      }

      const clean = audit()
      expect(clean.output).toContain('passed=true')
      expect(clean.exitCode).toBe(0)

      writeFileSync(join(project, 'docs/guide/forgotten.md'), '# Forgotten\n')
      const broken = audit()
      expect(broken.output).toContain('forgotten')
      expect(broken.exitCode).toBe(1)
    }
    finally {
      rmSync(project, { recursive: true, force: true })
    }
  }, 60_000)

  it('sends each policy sunset to a guide that exists', () => {
    for (const { policyId, successorUrl } of OPENFARMING_REGULATORY_SUNSETS)
      expect(existsSync(join(ROOT, `${new URL(successorUrl).pathname.slice(1)}.md`)), `${policyId}: ${successorUrl}`).toBe(true)
  })
})
