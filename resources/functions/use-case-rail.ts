/**
 * Previous and next controls for the home page's use-case rail.
 *
 * The rail is a horizontal scroll-snap list, so touch, trackpad and the arrow
 * keys (it is a focusable region) already move it. The buttons are for a
 * mouse, where a sideways scroll is not obvious. Each press moves about one
 * view's width and lets scroll snapping settle on a card edge.
 */

export interface RailEdges {
  atStart: boolean
  atEnd: boolean
}

/** Sub-pixel positions on zoomed or high-DPI screens leave a card a fraction out of view. */
const EDGE_TOLERANCE_PX = 2

/**
 * Whether the rail can move further back or forward: whether its first and
 * last cards are fully in view. Measured on the cards rather than on the
 * scroll offset, because mandatory snapping rests on the last card's snap
 * point, which can be short of the largest scroll offset.
 */
export function railEdges(rail: HTMLElement | null): RailEdges {
  const cards = rail?.firstElementChild?.children
  if (!rail || !cards || cards.length === 0)
    return { atStart: true, atEnd: true }
  const view = rail.getBoundingClientRect()
  return {
    atStart: cards[0]!.getBoundingClientRect().left >= view.left - EDGE_TOLERANCE_PX,
    atEnd: cards[cards.length - 1]!.getBoundingClientRect().right <= view.right + EDGE_TOLERANCE_PX,
  }
}

/** The rail a control belongs to: the `[data-rail]` element in the same section. */
export function railFor(control: Element | null): HTMLElement | null {
  return control?.closest('section')?.querySelector<HTMLElement>('[data-rail]') ?? null
}

/**
 * Scroll the rail one view back (-1) or forward (1). Most of a view rather
 * than all of it, so the card at the edge stays in sight as a reference.
 */
export function stepRail(rail: HTMLElement | null, direction: -1 | 1, reduceMotion: boolean): void {
  if (!rail)
    return
  rail.scrollBy({ left: direction * Math.max(rail.clientWidth * 0.85, 1), behavior: reduceMotion ? 'auto' : 'smooth' })
}
