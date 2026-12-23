/**
 * Keeps `/dashboard/drone` current while it is open: asks the server whether
 * anything about the holding's drones changed, and loads the page again when
 * it did. Someone typing into a form is never interrupted.
 */

const WAITING_MS = 4_000
const CONNECTED_MS = 20_000

interface DroneNews { signature?: unknown, waiting?: unknown }

/** Load the page again without the notice of what was last pressed; the drone that was awaited is announced. */
function showNews(arrived: boolean): void {
  const url = new URL(location.href)
  for (const key of ['ok', 'e', 'code'])
    url.searchParams.delete(key)
  if (arrived)
    url.searchParams.set('ok', 'connected')
  location.replace(url)
}

/** Whether a visitor is in the middle of filling something in. */
function isTyping(host: HTMLElement): boolean {
  return [...host.querySelectorAll<HTMLInputElement>('input:not([type="hidden"])')]
    .some(input => input === document.activeElement || input.value !== input.defaultValue)
}

/** Start watching; the returned function stops it. */
export function watchDroneSetup(): () => void {
  const host = typeof document === 'undefined' ? null : document.querySelector<HTMLElement>('[data-drone-setup]')
  if (!host)
    return () => {}
  const { farm = '', signature = '', waiting = '' } = host.dataset
  let timer: ReturnType<typeof setTimeout> | undefined
  let stopped = false

  const ask = async () => {
    try {
      if (!document.hidden && !isTyping(host)) {
        const response = await fetch(`/api/dashboard/drone/status?farm_id=${encodeURIComponent(farm)}`, { headers: { Accept: 'application/json' }, credentials: 'same-origin' })
        // Signed out or no longer allowed: the page keeps what it has.
        if (response.status === 401 || response.status === 403)
          return
        const news = response.ok ? ((await response.json()) as { data?: DroneNews }).data : undefined
        if (typeof news?.signature === 'string' && news.signature !== signature && !stopped && !isTyping(host))
          return showNews(waiting === '1' && news.waiting === false)
      }
    }
    catch {
      // Out of signal in the yard. The next round asks again.
    }
    if (!stopped)
      timer = setTimeout(() => void ask(), waiting === '1' ? WAITING_MS : CONNECTED_MS)
  }
  timer = setTimeout(() => void ask(), waiting === '1' ? WAITING_MS : CONNECTED_MS)

  return () => {
    stopped = true
    clearTimeout(timer)
  }
}
