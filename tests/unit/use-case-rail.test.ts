import { describe, expect, test } from 'bun:test'
import { railEdges, railFor, stepRail } from '../../resources/functions/use-case-rail'

/** A rail 1000px wide at x=0 whose cards sit at the given left/right edges. */
function rail(cards: [number, number][], scrolls: unknown[] = []): HTMLElement {
  const box = (left: number, right: number) => ({ getBoundingClientRect: () => ({ left, right }) })
  return {
    clientWidth: 1000,
    getBoundingClientRect: () => ({ left: 0, right: 1000 }),
    firstElementChild: { children: cards.map(([l, r]) => box(l, r)) },
    scrollBy: (options: unknown) => scrolls.push(options),
  } as unknown as HTMLElement
}

describe('use-case rail', () => {
  test('at rest on the first card only the next control is live', () => {
    expect(railEdges(rail([[200, 500], [520, 820], [840, 1140], [1160, 1460]]))).toEqual({ atStart: true, atEnd: false })
  })

  test('part way along both controls are live', () => {
    expect(railEdges(rail([[-700, -400], [-380, -80], [-60, 240], [1160, 1460]]))).toEqual({ atStart: false, atEnd: false })
  })

  test('the end is the last card in view, not the largest scroll offset', () => {
    // Mandatory snapping rests on the last card's snap point, which can be
    // short of the largest offset, so an offset test never reached the end.
    expect(railEdges(rail([[-900, -600], [-280, 20], [40, 340], [522, 822]]))).toEqual({ atStart: false, atEnd: true })
  })

  test('a card a sub-pixel past the edge counts as in view', () => {
    expect(railEdges(rail([[-1.5, 300], [320, 1001.5]]))).toEqual({ atStart: true, atEnd: true })
  })

  test('a missing or empty rail offers no movement', () => {
    expect(railEdges(null)).toEqual({ atStart: true, atEnd: true })
    expect(railEdges(rail([]))).toEqual({ atStart: true, atEnd: true })
  })

  test('a step moves most of a view, smoothly unless motion is reduced', () => {
    const scrolls: unknown[] = []
    stepRail(rail([[0, 300]], scrolls), 1, false)
    stepRail(rail([[0, 300]], scrolls), -1, true)
    expect(scrolls).toEqual([{ left: 850, behavior: 'smooth' }, { left: -850, behavior: 'auto' }])
  })

  test('a control finds the rail in its own section', () => {
    const found = {} as HTMLElement
    const control = { closest: (s: string) => s === 'section' ? { querySelector: (q: string) => q === '[data-rail]' ? found : null } : null } as unknown as Element
    expect(railFor(control)).toBe(found)
    expect(railFor(null)).toBeNull()
  })
})
