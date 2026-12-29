import { describe, expect, it } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import process from 'node:process'
import { markdownToHtml } from '@stacksjs/bunpress'
import docsConfig from '../../config/docs'

const ROOT = resolve(import.meta.dir, '../..')
const guide = readFileSync(resolve(ROOT, 'docs/guide/emails.md'), 'utf8')
const pages = readdirSync(resolve(ROOT, 'docs/public/emails'))

describe('the guide page with every email', () => {
  it('shows each email exactly as the code composes it now', async () => {
    const build = Bun.spawn([process.execPath, 'scripts/build-email-previews.ts', '--check'], {
      cwd: ROOT,
      // Another name and address than the live site's must not end up in the guide.
      env: { ...process.env, APP_NAME: 'Somewhere else', APP_URL: 'elsewhere.test', TZ: 'America/New_York' },
      stdout: 'pipe',
      stderr: 'pipe',
    })
    const [errors, code] = await Promise.all([new Response(build.stderr).text(), build.exited])
    expect(errors).not.toContain('emails.md')
    expect(errors).not.toContain('docs/public/emails')
    expect(code).toBe(0)
  }, 60_000)

  it('frames every email without scripts', async () => {
    const { html } = await markdownToHtml(guide, resolve(ROOT, 'docs'))
    const frames = html.match(/<iframe class="bp-email-rendered"[^>]*>/g) ?? []
    expect(frames).toHaveLength(pages.length)
    expect(frames.filter(frame => !frame.includes('sandbox=""'))).toEqual([])
    // The live site finds `name/index.html`, and answers `name.html` with a 404.
    expect(frames.map(frame => frame.match(/ src="([^"]*)"/)?.[1]?.replace(/^.*\/emails\//, '')).sort()).toEqual(pages.map(page => `${page}/index.html`).sort())
    expect(html.match(/class="bp-email-copy"/g)).toHaveLength(pages.length)
  })

  it('sizes the frames without replacing the scripts of the docs', () => {
    expect(guide).toContain('<script src="/email-previews.js" defer></script>')
    // Setting this drops BunPress's own scripts, the dark mode button among them.
    expect(docsConfig.markdown?.scripts).toBeUndefined()
  })

  it('keeps links in the frames from opening, and the samples out of search engines', () => {
    for (const page of pages) {
      const html = readFileSync(resolve(ROOT, 'docs/public/emails', page, 'index.html'), 'utf8')
      expect(html, page).toContain('<base target="_blank">')
      expect(html, page).toContain('content="noindex"')
      expect(html, page).not.toContain('<script')
      expect(html, page).not.toContain('elsewhere')
    }
  })

  it('covers every file that composes emails', () => {
    const source = readFileSync(resolve(ROOT, 'scripts/build-email-previews.ts'), 'utf8')
    const mailers = readdirSync(resolve(ROOT, 'app/Mail')).filter(file => file.endsWith('.ts') && file !== 'layout.ts')
    for (const file of mailers)
      expect(source, file).toContain(`../app/Mail/${file.replace(/\.ts$/, '')}'`)
  })
})
