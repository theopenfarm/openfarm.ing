import { expect, it } from 'bun:test'
import { readFileSync } from 'node:fs'

const css = readFileSync('public/site.css', 'utf8')

it('lets each hero headline paint at full opacity on its first frame', () => {
  for (const view of ['resources/views/index.stx', 'resources/views/coming-soon.stx']) {
    const h1 = readFileSync(view, 'utf8').match(/<h1\b[^>]*>/)?.[0] ?? ''
    expect(h1).toContain('enter')
    expect(h1).toContain('enter-settle')
  }
  const keyframes = css.slice(css.indexOf('@keyframes enter-settle'))
  const body = keyframes.slice(0, keyframes.indexOf('}\n  }') + 1)
  expect(body).toContain('transform')
  expect(body).not.toContain('opacity')
  expect(css).toMatch(/\.enter\.enter-settle\s*\{\s*animation-name: enter-settle;/)
})
