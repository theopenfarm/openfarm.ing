/** Refresh only server-rendered results. Keep the original controls, focus and IME composition. */
export function mountLiveSearch(afterUpdate?: () => void): () => void {
  const form = document.querySelector<HTMLFormElement>('form[data-live-search]')
  const results = document.querySelector<HTMLElement>('[data-search-results]')
  if (!form || !results)
    return () => {}
  const notice = form.querySelector<HTMLElement>('[data-search-error]')
  let timer: ReturnType<typeof setTimeout> | undefined
  let request: AbortController | undefined

  function stop(): void {
    clearTimeout(timer)
    request?.abort()
    results?.removeAttribute('aria-busy')
  }

  async function refresh(): Promise<void> {
    if (!form || !results || !form.isConnected)
      return
    const url = new URL(location.pathname, location.origin)
    for (const [name, value] of new FormData(form)) {
      if (typeof value === 'string' && value)
        url.searchParams.append(name, value)
    }
    const controller = new AbortController()
    request = controller
    results.setAttribute('aria-busy', 'true')
    try {
      const response = await fetch(url, { signal: controller.signal, cache: 'no-store', headers: { Accept: 'text/html' } })
      if (!response.ok || response.redirected)
        throw new Error('Search unavailable')
      const page = new DOMParser().parseFromString(await response.text(), 'text/html')
      const fresh = page.querySelector('[data-search-results]')
      if (controller.signal.aborted || !form.isConnected)
        return
      if (!fresh)
        throw new Error('Missing results')
      results.replaceChildren(...Array.from(fresh.childNodes))
      for (const filter of document.querySelectorAll<HTMLElement>('[data-search-filters]')) {
        const replacement = page.querySelector(`[data-search-filters="${filter.dataset.searchFilters}"]`)
        if (replacement)
          filter.replaceChildren(...Array.from(replacement.childNodes))
      }
      url.hash = new URL(form.action).hash
      history.replaceState(history.state, '', url)
      afterUpdate?.()
    }
    catch {
      if (!controller.signal.aborted && notice)
        notice.hidden = false
    }
    finally {
      if (!controller.signal.aborted)
        results.removeAttribute('aria-busy')
    }
  }

  function changed(event: Event): void {
    stop()
    if (notice)
      notice.hidden = true
    if (event instanceof InputEvent && event.isComposing)
      return
    timer = setTimeout(refresh, 260)
  }

  form.addEventListener('input', changed)
  form.addEventListener('submit', stop)
  return () => {
    stop()
    form.removeEventListener('input', changed)
    form.removeEventListener('submit', stop)
  }
}
