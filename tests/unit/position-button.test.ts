import { afterEach, describe, expect, it } from 'bun:test'
import { Window } from 'very-happy-dom'
import { mountPositionButtons } from '../../resources/functions/console-helpers'

const scope = globalThis as unknown as Record<string, unknown>
const before = { document: scope.document, navigator: scope.navigator }
type Answer = (found: (position: unknown) => void, failed: (problem: { code: number }) => void) => void

function page(into: string, fields: string[], answer: Answer | null) {
  const window = new Window({ url: 'http://localhost/dashboard/fields' })
  window.document.body!.innerHTML = `<form>${fields.map(name => `<input name="${name}">`).join('')}
    <div data-use-position="${into}" hidden><button type="button">Use my position</button>
    <span role="status" data-looking="Looking" data-found="Within {metres} m" data-denied="Denied" data-failed="Failed"></span></div></form>`
  scope.document = window.document
  Object.defineProperty(globalThis, 'navigator', { value: answer ? { geolocation: { getCurrentPosition: answer } } : {}, configurable: true })
  const letGo = mountPositionButtons()
  const element = (selector: string) => window.document.querySelector(selector) as any
  return { letGo, box: element('[data-use-position]'), press: () => element('button').click(), status: () => element('[role="status"]').textContent, value: (name: string) => element(`[name="${name}"]`).value }
}

afterEach(() => {
  scope.document = before.document
  Object.defineProperty(globalThis, 'navigator', { value: before.navigator, configurable: true })
})

describe('Use my position', () => {
  const here: Answer = found => found({ coords: { latitude: 48.1234567, longitude: -1.5, accuracy: 7.2 } })

  it('fills two fields, or one that takes both, only once it is pressed', () => {
    const two = page('latitude longitude', ['latitude', 'longitude'], here)
    expect([two.box.hidden, two.value('latitude')]).toEqual([false, ''])
    two.press()
    expect([two.value('latitude'), two.value('longitude'), two.status()]).toEqual(['48.123457', '-1.500000', 'Within 8 m'])
    const one = page('position', ['position'], here)
    one.press()
    expect(one.value('position')).toBe('48.123457, -1.500000')
  })

  it('says why it could not, and leaves what was typed alone', () => {
    for (const [code, said] of [[1, 'Denied'], [3, 'Failed']] as const) {
      const form = page('position', ['position'], (_, failed) => failed({ code }))
      form.press()
      expect([form.status(), form.value('position')]).toEqual([said, ''])
    }
  })

  it('stays hidden where the browser cannot say, or the form has no such field', () => {
    expect(page('position', ['position'], null).box.hidden).toBe(true)
    expect(page('latitude longitude', ['latitude'], here).box.hidden).toBe(true)
  })

  it('stops listening when the page lets go', () => {
    const form = page('position', ['position'], here)
    form.letGo()
    form.press()
    expect(form.value('position')).toBe('')
  })
})
