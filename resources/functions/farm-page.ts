/**
 * What a farm's page does in the browser: photos open in a viewer on the page,
 * and it says how often it was looked at. Without JavaScript a photo is a link
 * to the whole picture, and nothing is counted.
 */

interface ViewerPhoto { href: string, caption: string, alt: string }

/** Moved this far sideways, a finger turns the page. */
const SWIPE = 45

/** Open the page's photos (`a[data-photo]`) in the dialog from `partials/photo-viewer.stx`. */
export function mountPhotoViewer(): () => void {
  const dialog = document.querySelector<HTMLDialogElement>('dialog[data-photo-viewer]')
  const links = Array.from(document.querySelectorAll<HTMLAnchorElement>('a[data-photo]'))
  if (!dialog || links.length === 0 || typeof dialog.showModal !== 'function')
    return () => {}

  // A photo can be on the page twice, and is in the viewer once.
  const photos: ViewerPhoto[] = []
  for (const link of links) {
    const known = photos.find(photo => photo.href === link.href)
    if (!known)
      photos.push({ href: link.href, caption: link.dataset.caption ?? '', alt: link.querySelector('img')?.alt ?? '' })
  }
  const part = <T extends HTMLElement>(name: string): T => dialog.querySelector<T>(`[data-viewer-${name}]`)!
  const image = part<HTMLImageElement>('image')
  const caption = part('caption')
  const count = part('count')
  const listeners = new AbortController()
  const { signal } = listeners
  let index = 0

  const show = (to: number): void => {
    index = (to + photos.length) % photos.length
    const photo = photos[index]!
    // The one before must not stand under the new caption while this one loads.
    image.removeAttribute('src')
    image.srcset = `${photo.href}?width=1280 1280w, ${photo.href} 1600w`
    image.src = photo.href
    image.alt = photo.alt
    caption.textContent = photo.caption
    count.textContent = `${index + 1} / ${photos.length}`
    part<HTMLAnchorElement>('original').href = photo.href
  }

  for (const link of links) {
    link.addEventListener('click', (event) => {
      // With a key held down the browser opens a tab, as for any link.
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
        return
      event.preventDefault()
      show(photos.findIndex(photo => photo.href === link.href))
      dialog.showModal()
    }, { signal })
  }
  for (const [name, step] of [['previous', -1], ['next', 1]] as const) {
    const button = part<HTMLButtonElement>(name)
    button.hidden = photos.length < 2
    button.addEventListener('click', () => show(index + step), { signal })
  }
  part('close').addEventListener('click', () => dialog.close(), { signal })
  dialog.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault()
      show(index + (event.key === 'ArrowLeft' ? -1 : 1))
    }
  }, { signal })
  // Beside the picture is outside of it.
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog || event.target === part('stage'))
      dialog.close()
  }, { signal })
  let from: { x: number, y: number } | null = null
  const stage = part('stage')
  stage.addEventListener('touchstart', (event) => {
    const touch = event.touches[0]
    from = event.touches.length === 1 && touch ? { x: touch.clientX, y: touch.clientY } : null
  }, { signal, passive: true })
  stage.addEventListener('touchend', (event) => {
    const touch = event.changedTouches[0]
    if (from && touch && photos.length > 1) {
      const x = touch.clientX - from.x
      if (Math.abs(x) > SWIPE && Math.abs(x) > Math.abs(touch.clientY - from.y) * 1.5)
        show(index + (x > 0 ? -1 : 1))
    }
    from = null
  }, { signal, passive: true })

  return () => {
    listeners.abort()
    if (dialog.open)
      dialog.close()
  }
}

/**
 * Tell the farm's page that it was looked at, and which way of getting in
 * touch was used (`data-visit` on a link). The server adds it to a sum for the
 * day; nothing about the visitor is sent, read or stored here.
 */
export function mountVisitCounts(): () => void {
  const address = document.querySelector<HTMLElement>('[data-visits]')?.dataset.visits
  if (!address)
    return () => {}
  const count = (what: string): void => {
    void fetch(address, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ what }), credentials: 'same-origin', keepalive: true }).catch(() => {})
  }
  const listeners = new AbortController()
  const { signal } = listeners
  // A tab opened in the background is not looked at yet.
  if (document.visibilityState === 'visible') {
    count('view')
  }
  else {
    const seen = new AbortController()
    signal.addEventListener('abort', () => seen.abort())
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState !== 'visible')
        return
      seen.abort()
      count('view')
    }, { signal: seen.signal })
  }
  for (const link of Array.from(document.querySelectorAll<HTMLAnchorElement>('a[data-visit]')))
    link.addEventListener('click', () => count(link.dataset.visit ?? ''), { signal })
  return () => listeners.abort()
}
