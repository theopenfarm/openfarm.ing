import { describe, expect, it } from 'bun:test'
import { join, resolve } from 'node:path'
import { initials } from '../../app/Support/avatar'

const root = resolve(import.meta.dir, '../..')

describe('top bar', () => {
  it('writes initials from the name and leaves a note in brackets out', () => {
    expect(initials('Maria Keller', 'maria@example.test')).toBe('MK')
    expect(initials('Martin Lindner (Demo)', 'martin@example.test')).toBe('ML')
    expect(initials('Özlem', 'o@example.test')).toBe('Ö')
    expect(initials('', 'hof@example.test')).toBe('H')
  })

  it('opens the menu over the page, so nothing on it moves', async () => {
    const css = await Bun.file(join(root, 'public/site.css')).text()
    const small = css.slice(css.indexOf('/* Mobile utility & labs sheet */'))
    expect(small.slice(0, small.indexOf('}'))).toMatch(/position: absolute;\s+top: 100%;/)
  })
})
