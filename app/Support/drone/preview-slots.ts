/**
 * Fair turns at the planning worker. The worker runs a few previews at once;
 * each account has at most one running or waiting, and when every slot is
 * busy the next account waits its turn in arrival order instead of being
 * refused, so a few slow previews cannot shut everyone else out.
 */
export interface PreviewSlots {
  /** Resolves with a release function, or with the reason no turn was given. */
  acquire: (principal: number, signal: AbortSignal) => Promise<{ ok: true, release: () => void } | { ok: false, reason: 'already-running' | 'queue-full' | 'aborted' }>
  readonly running: number
  readonly waiting: number
}

export function createPreviewSlots(capacity: number, maxWaiting: number): PreviewSlots {
  const running = new Set<number>()
  const queue: { principal: number, start: () => void }[] = []
  const busy = new Set<number>()

  const release = (principal: number) => {
    running.delete(principal)
    busy.delete(principal)
    const next = queue.shift()
    next?.start()
  }

  return {
    get running() { return running.size },
    get waiting() { return queue.length },
    acquire(principal, signal) {
      if (busy.has(principal))
        return Promise.resolve({ ok: false as const, reason: 'already-running' as const })
      if (signal.aborted)
        return Promise.resolve({ ok: false as const, reason: 'aborted' as const })
      let released = false
      const grant = () => {
        running.add(principal)
        return { ok: true as const, release: () => { if (!released) { released = true; release(principal) } } }
      }
      if (running.size < capacity && queue.length === 0) {
        busy.add(principal)
        return Promise.resolve(grant())
      }
      if (queue.length >= maxWaiting)
        return Promise.resolve({ ok: false as const, reason: 'queue-full' as const })
      busy.add(principal)
      return new Promise((resolve) => {
        const entry = {
          principal,
          start: () => {
            signal.removeEventListener('abort', abandon)
            resolve(grant())
          },
        }
        const abandon = () => {
          const index = queue.indexOf(entry)
          if (index >= 0)
            queue.splice(index, 1)
          busy.delete(principal)
          resolve({ ok: false, reason: 'aborted' })
        }
        signal.addEventListener('abort', abandon, { once: true })
        queue.push(entry)
      })
    },
  }
}
