import { describe, expect, it } from 'bun:test'
import { createPreviewSlots } from '../../app/Support/drone/preview-slots'

const live = () => new AbortController().signal

describe('planning preview turns', () => {
  it('lets other accounts wait their turn instead of refusing them while the worker is busy', async () => {
    const slots = createPreviewSlots(2, 4)
    const a = await slots.acquire(1, live())
    const b = await slots.acquire(2, live())
    expect(a.ok && b.ok).toBe(true)
    expect(slots.running).toBe(2)

    const order: number[] = []
    const c = slots.acquire(3, live()).then((turn) => { order.push(3); return turn })
    const d = slots.acquire(4, live()).then((turn) => { order.push(4); return turn })
    expect(slots.waiting).toBe(2)

    if (a.ok)
      a.release()
    const third = await c
    expect(third.ok).toBe(true)
    if (b.ok)
      b.release()
    const fourth = await d
    expect(fourth.ok).toBe(true)
    // In the order they arrived.
    expect(order).toEqual([3, 4])
    expect(slots.waiting).toBe(0)
  })

  it('gives one account one preview at a time, and a released turn can be released only once', async () => {
    const slots = createPreviewSlots(4, 4)
    const first = await slots.acquire(7, live())
    expect(first.ok).toBe(true)
    expect(await slots.acquire(7, live())).toEqual({ ok: false, reason: 'already-running' })
    if (first.ok) {
      first.release()
      first.release()
    }
    expect(slots.running).toBe(0)
    expect((await slots.acquire(7, live())).ok).toBe(true)
  })

  it('bounds the waiting line and drops a waiter that gives up', async () => {
    const slots = createPreviewSlots(1, 1)
    const holder = await slots.acquire(1, live())
    const giveUp = new AbortController()
    const waiting = slots.acquire(2, giveUp.signal)
    expect(await slots.acquire(3, live())).toEqual({ ok: false, reason: 'queue-full' })
    giveUp.abort()
    expect(await waiting).toEqual({ ok: false, reason: 'aborted' })
    expect(slots.waiting).toBe(0)
    // The account that gave up can try again later.
    const again = slots.acquire(2, live())
    if (holder.ok)
      holder.release()
    expect((await again).ok).toBe(true)
  })
})
