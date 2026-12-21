import { describe, expect, it } from 'bun:test'
import { queryParam } from '../../app/Support/query-param'

describe('queryParam', () => {
  it('reads a parameter exactly, not as a substring of the URL', () => {
    expect(queryParam('https://openfarm.ing/dashboard?e=noholding', 'e')).toBe('noholding')
    expect(queryParam('https://openfarm.ing/rescue/abc?utm_source=sms', 'e')).toBe('')
    expect(queryParam('/dashboard/fields?farm=3&e=rescue_nofinds', 'e')).toBe('rescue_nofinds')
    expect(queryParam('/dashboard/fields?farm=3&e=rescue_nofinds', 'ok')).toBe('')
    expect(queryParam('/dashboard?name=ok=planned', 'ok')).toBe('')
  })

  it('is empty for a URL that does not parse', () => {
    expect(queryParam('http://[bad', 'e')).toBe('')
  })
})
