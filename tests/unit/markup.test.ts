import { describe, expect, it } from 'bun:test'
import { escapeMarkup, withoutForbiddenControls } from '../../app/Support/markup'

describe('markup escaping', () => {
  it('escapes the five characters that end a text node or a quoted attribute', () => {
    expect(escapeMarkup(`Tom & Jerry's "<farm>"`)).toBe('Tom &amp; Jerry&#39;s &quot;&lt;farm&gt;&quot;')
  })

  it('drops the control characters XML forbids, keeping tab and line breaks', () => {
    expect(escapeMarkup('A\u0000B\u0008C\u000BD\u001FE\u007FF\tG\nH\rI')).toBe('ABCDEF\tG\nH\rI')
    expect(withoutForbiddenControls('x\u0001y')).toBe('xy')
  })

  it('reads nothing as empty and anything else as its text', () => {
    expect(escapeMarkup(null)).toBe('')
    expect(escapeMarkup(undefined)).toBe('')
    expect(escapeMarkup(42)).toBe('42')
  })

  it('leaves an SVG with a forbidden character in a name parseable', () => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg"><title>${escapeMarkup('North\u0003 field & "yard"')}</title></svg>`
    expect(svg).toBe('<svg xmlns="http://www.w3.org/2000/svg"><title>North field &amp; &quot;yard&quot;</title></svg>')
  })
})
