/**
 * Externalized client interactivity for `/api-docs`: instant search, HTTP
 * method filtering, domain section collapse-free visibility, and one-click
 * `curl` snippet copy.
 */

export type ApiDomain = 'herding' | 'agronomy' | 'security' | 'fleet' | 'account' | 'platform'

/** The section an operation is listed under; the page names it in its language. */
export function classifyApiDomain(path: string): ApiDomain {
  if (path.startsWith('/api/herding'))
    return 'herding'
  if (path.startsWith('/api/agronomy'))
    return 'agronomy'
  if (path.startsWith('/api/security'))
    return 'security'
  if (path.startsWith('/api/fleet') || path.startsWith('/api/telemetry') || path.startsWith('/api/flights') || path.startsWith('/api/surveys'))
    return 'fleet'
  if (path.startsWith('/api/auth') || path.startsWith('/api/account') || path.startsWith('/api/holding') || path.startsWith('/api/onboarding') || path.startsWith('/api/gdpr'))
    return 'account'
  return 'platform'
}

export function buildCurlSnippet(method: string, path: string, origin = 'https://openfarm.ing'): string {
  const upper = method.toUpperCase()
  const url = `${origin.replace(/\/$/, '')}${path}`
  if (upper === 'GET' || upper === 'HEAD')
    return `curl -sS -H 'Accept: application/json' '${url}'`
  return `curl -sS -X ${upper} -H 'Content-Type: application/json' -H 'Accept: application/json' -d '{}' '${url}'`
}

export function mountApiExplorer(): () => void {
  if (typeof document === 'undefined')
    return () => {}

  const root = document.querySelector<HTMLElement>('[data-api-explorer="1"]')
  if (!root)
    return () => {}

  const searchInput = root.querySelector<HTMLInputElement>('[data-api-search]')
  const methodBtns = Array.from(root.querySelectorAll<HTMLButtonElement>('[data-api-method-filter]'))
  const groups = Array.from(root.querySelectorAll<HTMLElement>('[data-api-group]'))
  const rows = Array.from(root.querySelectorAll<HTMLElement>('[data-api-row]'))
  const countEl = root.querySelector<HTMLElement>('[data-api-visible-count]')
  const emptyEl = root.querySelector<HTMLElement>('[data-api-empty]')
  const copyBtns = Array.from(root.querySelectorAll<HTMLButtonElement>('[data-api-copy-curl]'))

  let activeMethod = 'ALL'
  const cleanups: (() => void)[] = []
  const on = (el: EventTarget | null, ev: string, fn: EventListener) => {
    if (!el)
      return
    el.addEventListener(ev, fn)
    cleanups.push(() => el.removeEventListener(ev, fn))
  }

  function applyFilter() {
    const q = (searchInput?.value ?? '').trim().toLowerCase()
    let visible = 0
    for (const row of rows) {
      const m = (row.dataset.method ?? '').toUpperCase()
      const hay = (row.dataset.search ?? '').toLowerCase()
      const show = (activeMethod === 'ALL' || m === activeMethod) && (!q || hay.includes(q))
      row.hidden = !show
      if (show)
        visible++
    }
    for (const group of groups) {
      const groupRows = Array.from(group.querySelectorAll<HTMLElement>('[data-api-row]'))
      const groupVisible = groupRows.filter(r => !r.hidden).length
      group.hidden = groupVisible === 0
      const groupCountEl = group.querySelector<HTMLElement>('[data-api-group-count]')
      if (groupCountEl)
        groupCountEl.textContent = String(groupVisible)
    }
    if (countEl)
      countEl.textContent = String(visible)
    if (emptyEl)
      emptyEl.hidden = visible > 0
  }

  on(searchInput, 'input', applyFilter)

  on(searchInput, 'keydown', (ev) => {
    const ke = ev as KeyboardEvent
    if (ke.key === 'Escape' && searchInput && searchInput.value) {
      searchInput.value = ''
      applyFilter()
    }
  })

  on(document, 'keydown', (ev) => {
    const ke = ev as KeyboardEvent
    if (ke.key !== '/' || ke.ctrlKey || ke.metaKey || ke.altKey || !searchInput)
      return
    const active = document.activeElement
    if (active && (/^(?:INPUT|TEXTAREA|SELECT)$/.test(active.tagName) || (active as HTMLElement).isContentEditable))
      return
    ke.preventDefault()
    searchInput.focus()
    searchInput.select()
  })

  for (const btn of methodBtns) {
    on(btn, 'click', () => {
      activeMethod = (btn.dataset.apiMethodFilter ?? 'ALL').toUpperCase()
      for (const b of methodBtns) {
        const onNow = b === btn
        b.classList.toggle('is-active', onNow)
        b.setAttribute('aria-pressed', onNow ? 'true' : 'false')
      }
      applyFilter()
    })
  }

  const copyTimers = new Map<HTMLButtonElement, ReturnType<typeof setTimeout>>()

  for (const btn of copyBtns) {
    on(btn, 'click', async () => {
      const method = btn.dataset.method ?? 'GET'
      const path = btn.dataset.path ?? '/'
      const origin = typeof location !== 'undefined' ? location.origin : 'https://openfarm.ing'
      const snippet = buildCurlSnippet(method, path, origin)
      try {
        if (!navigator.clipboard || typeof navigator.clipboard.writeText !== 'function')
          return
        await navigator.clipboard.writeText(snippet)
        const prev = copyTimers.get(btn)
        if (prev !== undefined)
          clearTimeout(prev)
        const original = btn.dataset.labelCopy ?? btn.textContent ?? 'Copy curl'
        btn.textContent = btn.dataset.labelCopied ?? 'Copied'
        const timer = setTimeout(() => {
          btn.textContent = original
          copyTimers.delete(btn)
        }, 1600)
        copyTimers.set(btn, timer)
      }
      catch {}
    })
  }

  return () => {
    for (const timer of copyTimers.values())
      clearTimeout(timer)
    copyTimers.clear()
    for (const fn of cleanups)
      fn()
  }
}
