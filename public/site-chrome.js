/*
 * Open Farming site chrome runtime.
 *
 * Extracted from layouts/site.stx so templates stay free of inline DOM/window
 * scripts and remain compatible with strict CSP and STX conventions.
 *
 * Theme initialization is NOT performed here: stx injects its own pre-paint
 * guard (`of-theme`) configured in site.config.ts. One owner only.
 */
;(function () {
  let swRegistered = false
  let scrollBound = false

  const desktopMegaQuery = typeof window.matchMedia === 'function' ? window.matchMedia('(min-width: 1200px)') : null

  function isDesktopMegaMode() {
    return !desktopMegaQuery || desktopMegaQuery.matches
  }

  function setMegaExpanded(panel, expanded) {
    const trigger = panel.querySelector('.nav-link')
    if (!trigger) return
    if (!isDesktopMegaMode()) {
      trigger.removeAttribute('aria-haspopup')
      trigger.removeAttribute('aria-expanded')
      return
    }
    trigger.setAttribute('aria-haspopup', 'true')
    trigger.setAttribute('aria-expanded', expanded ? 'true' : 'false')
  }

  function openMega(panel) {
    panel.classList.remove('mega-dismissed')
    panel.classList.add('mega-open')
    setMegaExpanded(panel, true)
  }

  function closeMega(panel) {
    panel.classList.remove('mega-open')
    setMegaExpanded(panel, false)
  }

  function syncAllMegaAria() {
    document.querySelectorAll('.has-mega').forEach((panel) => {
      setMegaExpanded(panel, false)
    })
  }

  if (desktopMegaQuery && typeof desktopMegaQuery.addEventListener === 'function') {
    desktopMegaQuery.addEventListener('change', syncAllMegaAria)
  }

  function bindMegaMenus() {
    document.querySelectorAll('.has-mega').forEach((panel) => {
      if (panel.dataset.megaBound === '1') return
      panel.dataset.megaBound = '1'
      setMegaExpanded(panel, false)

      panel.addEventListener('pointerenter', () => {
        if (!panel.classList.contains('mega-dismissed')) setMegaExpanded(panel, true)
      })

      // The keyboard way in: ArrowDown on the trigger opens the panel and
      // moves to its first link; ArrowUp or Escape closes it again. Enter
      // still follows the trigger's own link.
      const trigger = panel.querySelector('.nav-link')
      if (trigger) {
        trigger.setAttribute('aria-keyshortcuts', 'ArrowDown')
        trigger.addEventListener('keydown', (event) => {
          if (!isDesktopMegaMode()) return
          if (event.key === 'ArrowDown') {
            event.preventDefault()
            openMega(panel)
            const first = panel.querySelector('.mega a')
            if (first && typeof first.focus === 'function') first.focus()
          }
          else if (event.key === 'ArrowUp') {
            event.preventDefault()
            closeMega(panel)
          }
        })
      }

      panel.addEventListener('click', (event) => {
        if (event.target instanceof Element && event.target.closest('.mega a')) {
          panel.classList.add('mega-dismissed')
          closeMega(panel)
        }
      })

      panel.addEventListener('pointerleave', () => {
        panel.classList.remove('mega-dismissed')
        if (!panel.classList.contains('mega-open')) setMegaExpanded(panel, false)
      })

      panel.addEventListener('focusout', (event) => {
        if (!event.relatedTarget || !panel.contains(event.relatedTarget)) {
          panel.classList.remove('mega-dismissed')
          closeMega(panel)
        }
      })
    })
  }

  function setMobileNavOpen(open) {
    const header = document.querySelector('.site-nav')
    const toggle = document.getElementById('mobile-menu-toggle')
    if (!header || !toggle) return
    header.setAttribute('data-mobile-nav-open', open ? 'true' : 'false')
    toggle.setAttribute('aria-expanded', open ? 'true' : 'false')
    const openLabel = toggle.getAttribute('data-label-open') || 'Open menu'
    const closeLabel = toggle.getAttribute('data-label-close') || 'Close menu'
    toggle.setAttribute('aria-label', open ? closeLabel : openLabel)
  }

  function bindMobileMenu() {
    const toggle = document.getElementById('mobile-menu-toggle')
    if (!toggle || toggle.dataset.mobileBound === '1') return
    toggle.dataset.mobileBound = '1'

    toggle.addEventListener('click', () => {
      const header = document.querySelector('.site-nav')
      const isOpen = header && header.getAttribute('data-mobile-nav-open') === 'true'
      setMobileNavOpen(!isOpen)
    })

    const utilities = document.getElementById('nav-utilities')
    if (utilities) {
      utilities.addEventListener('click', (event) => {
        if (event.target instanceof Element && event.target.closest('a')) {
          setMobileNavOpen(false)
        }
      })
    }
  }

  // Close the menu sheet on a click anywhere else, the profile and the bell included.
  document.addEventListener('click', (event) => {
    const header = document.querySelector('.site-nav')
    if (!header || header.getAttribute('data-mobile-nav-open') !== 'true') return
    if (event.target instanceof Element && !event.target.closest('#nav-utilities, #mobile-menu-toggle')) {
      setMobileNavOpen(false)
    }
  })

  // Keyboard users close open mega menus or mobile menu with Escape and return focus.
  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return
    const header = document.querySelector('.site-nav')
    if (header && header.getAttribute('data-mobile-nav-open') === 'true') {
      setMobileNavOpen(false)
      const toggle = document.getElementById('mobile-menu-toggle')
      if (toggle && typeof toggle.focus === 'function') toggle.focus()
      return
    }
    const open = document.querySelector('.has-mega.mega-open, .has-mega:hover')
    if (!open) return
    const hadFocusInside = Boolean(document.activeElement && open.contains(document.activeElement))
    open.classList.add('mega-dismissed')
    closeMega(open)
    if (hadFocusInside) {
      const trigger = open.querySelector('.nav-link')
      if (trigger && typeof trigger.focus === 'function') trigger.focus()
      else if (document.activeElement && document.activeElement.blur) document.activeElement.blur()
    }
  })

  // Progressive confirmation guard for destructive POST forms (`data-confirm="..."`).
  // Uses the styled native `<dialog id="of-confirm-dialog">` when available,
  // falling back to `window.confirm()` if the element is absent.
  let pendingConfirmForm = null
  let pendingConfirmSubmitter = null

  function closeConfirmDialog(restoreFocus) {
    const dialog = document.getElementById('of-confirm-dialog')
    const trigger = pendingConfirmSubmitter
    pendingConfirmForm = null
    pendingConfirmSubmitter = null
    if (dialog instanceof HTMLDialogElement && dialog.open) dialog.close()
    if (restoreFocus && trigger && typeof trigger.focus === 'function') trigger.focus()
  }

  function bindConfirmDialog() {
    const dialog = document.getElementById('of-confirm-dialog')
    if (!(dialog instanceof HTMLDialogElement) || dialog.dataset.bound === '1') return
    dialog.dataset.bound = '1'
    const cancelBtn = document.getElementById('of-confirm-cancel')
    const proceedBtn = document.getElementById('of-confirm-proceed')
    if (cancelBtn) cancelBtn.addEventListener('click', () => closeConfirmDialog(true))
    if (proceedBtn) {
      proceedBtn.addEventListener('click', () => {
        const form = pendingConfirmForm
        const submitter = pendingConfirmSubmitter
        closeConfirmDialog(false)
        if (!(form instanceof HTMLFormElement) || !form.isConnected) return
        form.dataset.ofConfirmed = '1'
        if (typeof form.requestSubmit === 'function') {
          form.requestSubmit(submitter instanceof HTMLElement && form.contains(submitter) ? submitter : undefined)
        }
        else {
          form.submit()
        }
      })
    }
    dialog.addEventListener('cancel', (event) => {
      event.preventDefault()
      closeConfirmDialog(true)
    })
    dialog.addEventListener('click', (event) => {
      if (event.target === dialog) closeConfirmDialog(true)
    })
  }

  document.addEventListener('submit', (event) => {
    const form = event.target
    if (!(form instanceof HTMLFormElement)) return
    // A form with its own submit handler has asked already and sent the
    // request itself; asking again here would be a second, inert prompt.
    if (event.defaultPrevented) return
    const msg = form.getAttribute('data-confirm')
    if (!msg) return
    if (form.dataset.ofConfirmed === '1') {
      delete form.dataset.ofConfirmed
      return
    }
    const dialog = document.getElementById('of-confirm-dialog')
    const messageEl = document.getElementById('of-confirm-message')
    if (dialog instanceof HTMLDialogElement && typeof dialog.showModal === 'function' && messageEl) {
      event.preventDefault()
      bindConfirmDialog()
      pendingConfirmForm = form
      pendingConfirmSubmitter = event.submitter instanceof HTMLElement ? event.submitter : null
      messageEl.textContent = msg
      if (!dialog.open) dialog.showModal()
      const cancelBtn = document.getElementById('of-confirm-cancel')
      if (cancelBtn) cancelBtn.focus()
      return
    }
    if (!window.confirm(msg)) {
      event.preventDefault()
    }
  })

  // Native submissions and the forms that keep values share the same busy
  // state. Keep named submitters enabled so their values reach the server.
  function clearProgress(form) {
    form.removeAttribute('aria-busy')
    form.querySelectorAll('[data-inactive-submit]').forEach(button => button.removeAttribute('data-inactive-submit'))
    const status = document.getElementById('form-progress')
    if (status) status.textContent = ''
  }

  document.addEventListener('submit', (event) => {
    const form = event.target
    if (!(form instanceof HTMLFormElement) || form.target || form.method === 'dialog') return
    if (!event.defaultPrevented) {
      if (form.getAttribute('aria-busy') === 'true') {
        event.preventDefault()
        return
      }
      form.setAttribute('aria-busy', 'true')
      // A cancelled navigation or a download may leave this document visible.
      setTimeout(() => clearProgress(form), 30000)
    }
    if (form.getAttribute('aria-busy') !== 'true') return
    form.querySelectorAll('button[type="submit"]').forEach(button => {
      button.toggleAttribute('data-inactive-submit', !!event.submitter && button !== event.submitter)
    })
    const status = document.getElementById('form-progress')
    if (status) status.textContent = form.querySelector('.submit-pending')?.textContent || status.dataset.working
    const observer = new MutationObserver(() => {
      if (form.getAttribute('aria-busy') === 'true') return
      observer.disconnect()
      clearProgress(form)
    })
    observer.observe(form, { attributes: true, attributeFilter: ['aria-busy'] })
  })

  window.addEventListener('pageshow', () => {
    document.querySelectorAll('form[aria-busy="true"]').forEach(clearProgress)
  })

  function labelThemeToggle() {
    const button = document.getElementById('theme-toggle')
    if (!button) return
    const dark = document.documentElement.classList.contains('dark')
    const lightLabel = button.getAttribute('data-label-light') || 'Switch to light theme'
    const darkLabel = button.getAttribute('data-label-dark') || 'Switch to dark theme'
    button.setAttribute('aria-label', dark ? lightLabel : darkLabel)
    const labelSpan = button.querySelector('.nav-theme-text')
    if (labelSpan) {
      labelSpan.textContent = dark ? lightLabel : darkLabel
    }
    // Keep mobile browser chrome tint aligned when the user toggles dark/light manually.
    document.querySelectorAll('meta[name="theme-color"]').forEach((meta) => {
      meta.setAttribute('content', dark ? '#0c0f0b' : '#f3f5ef')
    })
  }

  if (typeof MutationObserver !== 'undefined') {
    new MutationObserver(labelThemeToggle).observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['class'],
    })
  }
  if (window.matchMedia) {
    const schemeQuery = window.matchMedia('(prefers-color-scheme: dark)')
    if (typeof schemeQuery.addEventListener === 'function')
      schemeQuery.addEventListener('change', labelThemeToggle)
  }

  /*
   * Pause/play control and reduced-motion pause for SMIL herd maps.
   * Keeps animated field diagrams accessible without replacing SMIL.
   */
  function bindHerdMaps() {
    const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const pauseText = document.body ? (document.body.getAttribute('data-pause-animation') || 'Pause animation') : 'Pause animation'
    const playText = document.body ? (document.body.getAttribute('data-play-animation') || 'Play animation') : 'Play animation'

    document.querySelectorAll('svg.herd-map').forEach((svg) => {
      if (svg.dataset.herdBound === '1') return
      if (svg.closest('[data-herd-deck="1"]') || svg.closest('[data-herd-compare="1"]')) return
      svg.dataset.herdBound = '1'
      if (typeof svg.pauseAnimations !== 'function' || typeof svg.unpauseAnimations !== 'function') return
      if (typeof svg.setCurrentTime === 'function') {
        try {
          svg.setCurrentTime(0)
        }
        catch {}
      }

      let paused = false
      if (reduce) {
        svg.pauseAnimations()
        paused = true
      }

      const figure = svg.closest('figure')
      if (!figure || figure.querySelector('.herd-play-toggle')) return

      const button = document.createElement('button')
      button.type = 'button'
      button.className = 'herd-play-toggle'
      const diagramName = svg.getAttribute('aria-label') || ''
      button.setAttribute('aria-label', diagramName ? `${paused ? playText : pauseText}: ${diagramName}` : (paused ? playText : pauseText))
      button.textContent = paused ? playText : pauseText
      button.addEventListener('click', () => {
        paused = !paused
        if (paused) svg.pauseAnimations()
        else svg.unpauseAnimations()
        button.setAttribute('aria-label', diagramName ? `${paused ? playText : pauseText}: ${diagramName}` : (paused ? playText : pauseText))
        button.textContent = paused ? playText : pauseText
      })

      const controls = figure.querySelector('.herd-map-controls')
      if (controls) controls.insertAdjacentElement('afterbegin', button)
      else svg.insertAdjacentElement('afterend', button)
    })
  }

  function registerFieldServiceWorkerOnce() {
    if (swRegistered) return
    swRegistered = true
    if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
      navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => {})
      document.addEventListener('submit', (event) => {
        const form = event.target instanceof HTMLFormElement ? event.target : null
        if (!form) return
        const action = form.getAttribute('action') || ''
        if (action.includes('/api/auth/sign-out') && navigator.serviceWorker.controller) {
          navigator.serviceWorker.controller.postMessage({ type: 'CLEAR_AUTH_CACHE' })
        }
      }, true)
    }
  }

  function bindScrollTopButton() {
    const btn = document.getElementById('of-scroll-top')
    if (!btn || btn.dataset.scrollTopBound === '1') return
    btn.dataset.scrollTopBound = '1'
    btn.addEventListener('click', () => {
      const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches
      window.scrollTo({ top: 0, behavior: reduce ? 'auto' : 'smooth' })
      const main = document.getElementById('main')
      if (main && typeof main.focus === 'function') {
        main.focus({ preventScroll: true })
      }
    })
  }

  function syncHeaderScrolled() {
    const y = window.scrollY || window.pageYOffset || 0
    const header = document.querySelector('.site-nav')
    if (header) {
      header.setAttribute('data-scrolled', y > 8 ? 'true' : 'false')
    }
    const topBtn = document.getElementById('of-scroll-top')
    if (topBtn) {
      const visible = y > 900
      topBtn.classList.toggle('is-visible', visible)
      topBtn.setAttribute('aria-hidden', visible ? 'false' : 'true')
      topBtn.tabIndex = visible ? 0 : -1
    }
  }

  function bindHeaderScroll() {
    syncHeaderScrolled()
    if (scrollBound) return
    scrollBound = true
    window.addEventListener('scroll', syncHeaderScrolled, { passive: true })
  }

  function centerActiveMobileNav() {
    const scrollCenter = (el) => {
      if (!el || typeof el.scrollIntoView !== 'function') return
      try {
        el.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'instant' })
      }
      catch {
        el.scrollIntoView({ inline: 'center', block: 'nearest' })
      }
    }
    if (window.matchMedia && window.matchMedia('(max-width: 1199px)').matches) {
      const nav = document.querySelector('.site-nav .nav-scroll')
      scrollCenter(nav ? nav.querySelector('.nav-link[aria-current="page"]') : null)
    }
  }

  // Fade only the side of a sideways list that has more to show.
  function bindEdgeFades() {
    document.querySelectorAll('.nav-scroll, .mobile-chip-rail, .rail, .console-table-wrap').forEach((list) => {
      const sync = () => {
        const hidden = list.scrollWidth - list.clientWidth
        const at = Math.abs(list.scrollLeft)
        list.style.setProperty('--edge-start', `${Math.min(36, Math.max(0, at - 1))}px`)
        list.style.setProperty('--edge-end', `${Math.min(36, Math.max(0, hidden - at - 1))}px`)
      }
      if (!list.dataset.edgesBound) {
        list.dataset.edgesBound = 'true'
        list.addEventListener('scroll', sync, { passive: true })
        if (typeof ResizeObserver !== 'undefined') new ResizeObserver(sync).observe(list)
      }
      sync()
    })
  }

  let notifEventSource = null
  let notifEventSourceFarm = ''
  let liveTimerInterval = null
  const baseDocumentTitle = document.title.replace(/^\(\d+\)\s+/, '')

  function urlBase64ToUint8Array(base64String) {
    const padding = '='.repeat((4 - (base64String.length % 4)) % 4)
    const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/')
    const raw = window.atob(base64)
    const out = new Uint8Array(raw.length)
    for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i)
    return out
  }

  function updateBellBadge(count) {
    const badge = document.getElementById('nav-notif-badge')
    const n = Math.max(0, Number(count) || 0)
    if (badge) {
      badge.textContent = String(n)
      badge.classList.toggle('hidden', n === 0)
    }
    if (document.querySelector('.site-nav[data-signed-in="true"]')) {
      document.title = n > 0 ? `(${n}) ${baseDocumentTitle}` : baseDocumentTitle
      try {
        if (n > 0 && typeof navigator.setAppBadge === 'function')
          navigator.setAppBadge(n).catch(() => {})
        else if (n === 0 && typeof navigator.clearAppBadge === 'function')
          navigator.clearAppBadge().catch(() => {})
      }
      catch {}
    }
  }

  function formatCountdownMs(ms) {
    const totalSec = Math.max(0, Math.floor(ms / 1000))
    const m = Math.floor(totalSec / 60)
    const s = totalSec % 60
    return `${m}:${String(s).padStart(2, '0')}`
  }

  function syncLiveActivityTimers() {
    const nodes = document.querySelectorAll('[data-live-timer-end]')
    if (nodes.length === 0) {
      if (liveTimerInterval) {
        window.clearInterval(liveTimerInterval)
        liveTimerInterval = null
      }
      return
    }
    const tick = () => {
      const now = Date.now()
      document.querySelectorAll('[data-live-timer-end]').forEach((el) => {
        const endMs = Number(el.getAttribute('data-live-timer-end') || '0')
        if (!Number.isFinite(endMs) || endMs <= 0) return
        const rem = endMs - now
        el.textContent = rem > 0 ? formatCountdownMs(rem) : 'Overdue'
      })
    }
    tick()
    if (!liveTimerInterval) liveTimerInterval = window.setInterval(tick, 1000)
  }

  function applyLiveActivityEvent(data) {
    const dock = document.getElementById('of-live-activity-dock')
    const list = document.getElementById('of-live-activity-list')
    if (!dock || !list || !data || !data.id) return
    const existing = list.querySelector(`[data-live-activity-id="${CSS.escape(String(data.id))}"]`)
    if (data.event === 'end') {
      if (existing) existing.remove()
      dock.hidden = list.children.length === 0
      syncLiveActivityTimers()
      return
    }
    const pill = existing || document.createElement('div')
    const isWarn = data.state && data.state.detailAccentTone === 'warning'
    pill.className = 'live-activity-pill' + (isWarn ? ' is-warning' : '')
    pill.setAttribute('data-live-activity-id', String(data.id))
    pill.textContent = ''
    const dot = document.createElement('span')
    dot.className = 'live-activity-dot'
    dot.setAttribute('aria-hidden', 'true')
    pill.appendChild(dot)
    const copy = document.createElement('div')
    copy.className = 'live-activity-copy'
    const strong = document.createElement('strong')
    strong.className = 'live-activity-status'
    strong.textContent = String((data.state && data.state.status) || 'Live')
    const detail = document.createElement('span')
    detail.className = 'live-activity-detail'
    detail.textContent = [data.title, data.state && data.state.detail].filter(Boolean).join(' · ')
    copy.appendChild(strong)
    copy.appendChild(detail)
    pill.appendChild(copy)
    const pct = Math.max(8, Math.min(100, Math.round(Number((data.state && data.state.progress) || 0) * 100)))
    const bar = document.createElement('span')
    bar.className = 'live-activity-progress'
    bar.setAttribute('aria-hidden', 'true')
    const fill = document.createElement('span')
    fill.style.width = `${pct}%`
    bar.appendChild(fill)
    pill.appendChild(bar)
    const trailing = document.createElement('span')
    trailing.className = 'live-activity-trailing telemetry'
    trailing.textContent = String((data.state && data.state.trailingText) || '')
    if (data.state && typeof data.state.timerEndsAt === 'number' && data.state.timerEndsAt > 0)
      trailing.setAttribute('data-live-timer-end', String(data.state.timerEndsAt))
    pill.appendChild(trailing)
    const actionHref = (data.state && Array.isArray(data.state.actions) && data.state.actions[0] && data.state.actions[0].deepLink) || data.href || '/dashboard/notifications'
    const actionLabel = (data.state && Array.isArray(data.state.actions) && data.state.actions[0] && data.state.actions[0].label) || 'Open'
    if (String(actionHref).startsWith('/') && !String(actionHref).startsWith('//')) {
      const a = document.createElement('a')
      a.href = String(actionHref)
      a.className = 'live-activity-action'
      a.textContent = String(actionLabel)
      pill.appendChild(a)
    }
    if (!existing) list.prepend(pill)
    dock.hidden = false
    syncLiveActivityTimers()
  }

  function playAlertChime() {
    try {
      if (window.localStorage.getItem('of-alert-sound') !== '1') return
      if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
      const Ctx = window.AudioContext || window.webkitAudioContext
      if (!Ctx) return
      const ctx = new Ctx()
      const now = ctx.currentTime
      ;[660, 880].forEach((freq, idx) => {
        const osc = ctx.createOscillator()
        const gain = ctx.createGain()
        osc.type = 'sine'
        osc.frequency.setValueAtTime(freq, now + idx * 0.11)
        gain.gain.setValueAtTime(0.001, now + idx * 0.11)
        gain.gain.exponentialRampToValueAtTime(0.08, now + idx * 0.11 + 0.02)
        gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.11 + 0.14)
        osc.connect(gain)
        gain.connect(ctx.destination)
        osc.start(now + idx * 0.11)
        osc.stop(now + idx * 0.11 + 0.16)
      })
      window.setTimeout(() => ctx.close().catch(() => {}), 500)
    }
    catch {}
  }

  function syncSoundButton() {
    const btn = document.getElementById('nav-notif-sound-btn')
    if (!btn) return
    let enabled = false
    try { enabled = window.localStorage.getItem('of-alert-sound') === '1' }
    catch {}
    btn.setAttribute('aria-pressed', enabled ? 'true' : 'false')
    btn.textContent = enabled
      ? (btn.getAttribute('data-label-on') || 'Sound on')
      : (btn.getAttribute('data-label-off') || 'Sound off')
    btn.classList.toggle('console-chip-link', enabled)
  }

  function bindCommandPalette() {
    const backdrop = document.getElementById('of-cmd-palette')
    const input = document.getElementById('of-cmd-input')
    const list = document.getElementById('of-cmd-list')
    const openBtn = document.getElementById('of-cmd-open')
    const closeBtn = document.getElementById('of-cmd-close')
    if (!backdrop || !input || !list) return

    let activeIndex = 0
    let debounceTimer = null

    const highlight = (idx) => {
      const items = list.querySelectorAll('.of-cmd-item')
      if (!items.length) return
      activeIndex = ((idx % items.length) + items.length) % items.length
      items.forEach((el, i) => {
        el.classList.toggle('is-active', i === activeIndex)
        el.setAttribute('aria-selected', i === activeIndex ? 'true' : 'false')
      })
      items[activeIndex].scrollIntoView({ block: 'nearest' })
    }

    const renderResults = (items) => {
      list.textContent = ''
      activeIndex = 0
      if (!Array.isArray(items) || items.length === 0) {
        const empty = document.createElement('li')
        empty.className = 'of-cmd-empty'
        empty.textContent = input.getAttribute('data-label-empty') || 'No matching holdings, findings, or pages.'
        list.appendChild(empty)
        return
      }
      items.forEach((item, idx) => {
        const li = document.createElement('li')
        li.className = 'of-cmd-item' + (idx === 0 ? ' is-active' : '') + (item.urgent ? ' is-urgent' : '')
        li.setAttribute('role', 'option')
        li.setAttribute('aria-selected', idx === 0 ? 'true' : 'false')
        const a = document.createElement('a')
        a.href = (item.href && String(item.href).startsWith('/') && !String(item.href).startsWith('//')) ? item.href : '/dashboard'
        a.className = 'of-cmd-link'
        const left = document.createElement('span')
        left.className = 'of-cmd-copy'
        const title = document.createElement('strong')
        title.textContent = item.title
        const sub = document.createElement('span')
        sub.textContent = item.subtitle || ''
        left.appendChild(title)
        left.appendChild(sub)
        a.appendChild(left)
        if (item.badge) {
          const badge = document.createElement('span')
          badge.className = 'state-tag' + (item.urgent ? ' state-requested' : '')
          badge.textContent = item.badge
          a.appendChild(badge)
        }
        li.appendChild(a)
        li.addEventListener('mouseenter', () => highlight(idx))
        list.appendChild(li)
      })
    }

    const fetchResults = async (q) => {
      try {
        const res = await fetch(`/api/workspace/search?q=${encodeURIComponent(q || '')}`, { headers: { Accept: 'application/json' } })
        if (!res.ok) return
        const data = await res.json()
        renderResults(data.items || [])
      }
      catch {}
    }

    const openPalette = () => {
      backdrop.hidden = false
      input.value = ''
      input.focus()
      fetchResults('')
    }

    const closePalette = () => {
      backdrop.hidden = true
      if (openBtn && typeof openBtn.focus === 'function') openBtn.focus()
    }

    if (openBtn && openBtn.dataset.cmdBound !== '1') {
      openBtn.dataset.cmdBound = '1'
      openBtn.addEventListener('click', openPalette)
    }
    if (closeBtn && closeBtn.dataset.cmdBound !== '1') {
      closeBtn.dataset.cmdBound = '1'
      closeBtn.addEventListener('click', closePalette)
    }
    if (backdrop.dataset.cmdBound !== '1') {
      backdrop.dataset.cmdBound = '1'
      backdrop.addEventListener('click', (event) => {
        if (event.target === backdrop) closePalette()
      })
      input.addEventListener('input', () => {
        if (debounceTimer) window.clearTimeout(debounceTimer)
        debounceTimer = window.setTimeout(() => fetchResults(input.value.trim()), 110)
      })
      input.addEventListener('keydown', (event) => {
        if (event.key === 'ArrowDown') {
          event.preventDefault()
          highlight(activeIndex + 1)
        }
        else if (event.key === 'ArrowUp') {
          event.preventDefault()
          highlight(activeIndex - 1)
        }
        else if (event.key === 'Enter') {
          const activeLink = list.querySelector('.of-cmd-item.is-active a')
          if (activeLink) {
            event.preventDefault()
            backdrop.hidden = true
            activeLink.click()
          }
        }
        else if (event.key === 'Escape') {
          event.preventDefault()
          closePalette()
        }
      })
    }

    if (!document.documentElement.dataset.cmdKeyBound) {
      document.documentElement.dataset.cmdKeyBound = '1'
      document.addEventListener('keydown', (event) => {
        if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
          const dlg = document.getElementById('of-cmd-palette')
          if (!dlg) return
          event.preventDefault()
          if (dlg.hidden) {
            const btn = document.getElementById('of-cmd-open')
            if (btn) btn.click()
          }
          else {
            dlg.hidden = true
          }
        }
      })
    }
  }

  function bindSupportViewFilter() {
    const input = document.getElementById('support-view-search')
    if (!input || input.dataset.filterBound === '1') return
    input.dataset.filterBound = '1'
    input.addEventListener('input', () => {
      const q = input.value.trim().toLowerCase()
      document.querySelectorAll('tr[data-support-row]').forEach((row) => {
        const hay = row.getAttribute('data-support-row') || ''
        row.hidden = Boolean(q && !hay.includes(q))
      })
    })
  }

  function showLiveToast(title, body, href, severity) {
    const stack = document.getElementById('of-toast-stack')
    if (!stack) return
    const el = document.createElement('div')
    el.className = 'of-toast' + (severity === 'critical' || severity === 'high' ? ' of-toast-urgent' : '')
    el.setAttribute('role', 'status')
    const head = document.createElement('div')
    head.className = 'of-toast-head'
    const strong = document.createElement('strong')
    strong.textContent = String(title || 'Notification')
    const closeBtn = document.createElement('button')
    closeBtn.type = 'button'
    closeBtn.className = 'of-toast-close'
    closeBtn.setAttribute('aria-label', 'Close')
    closeBtn.textContent = '×'
    closeBtn.addEventListener('click', () => el.remove())
    head.appendChild(strong)
    head.appendChild(closeBtn)
    el.appendChild(head)
    if (body) {
      const p = document.createElement('p')
      p.textContent = String(body)
      el.appendChild(p)
    }
    if (href && String(href).startsWith('/') && !String(href).startsWith('//')) {
      const a = document.createElement('a')
      a.href = String(href)
      a.className = 'of-toast-link'
      a.textContent = 'Open'
      el.appendChild(a)
    }
    stack.appendChild(el)
    while (stack.children.length > 3) stack.firstElementChild.remove()
    window.setTimeout(() => { if (el.parentNode) el.remove() }, 9000)
  }

  async function syncDrawerPushButton() {
    const btn = document.getElementById('nav-notif-push-btn')
    const toggle = document.getElementById('nav-notif-toggle')
    if (!btn || !toggle) return
    const span = btn.querySelector('span')
    if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
      btn.hidden = true
      return
    }
    btn.hidden = false
    if (Notification.permission === 'denied') {
      if (span) span.textContent = toggle.getAttribute('data-label-push-blocked') || 'Push blocked'
      btn.disabled = true
      return
    }
    try {
      const reg = await navigator.serviceWorker.getRegistration('/')
      const sub = reg ? await reg.pushManager.getSubscription() : null
      if (sub) {
        if (span) span.textContent = toggle.getAttribute('data-label-push-enabled') || 'Push enabled'
        btn.disabled = true
        return
      }
    }
    catch {}
    if (span) span.textContent = toggle.getAttribute('data-label-enable-push') || 'Enable push'
    btn.disabled = false
  }

  async function enablePushFromDrawer() {
    const btn = document.getElementById('nav-notif-push-btn')
    if (!btn || btn.disabled) return
    btn.disabled = true
    try {
      const perm = Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission()
      if (perm !== 'granted') {
        await syncDrawerPushButton()
        return
      }
      const keyRes = await fetch('/api/notifications/push/vapid-key', { headers: { Accept: 'application/json' } })
      const keyJson = await keyRes.json().catch(() => null)
      if (!keyRes.ok || !keyJson || !keyJson.publicKey) return
      let reg = await navigator.serviceWorker.getRegistration('/')
      if (!reg) {
        await navigator.serviceWorker.register('/sw.js', { scope: '/' })
        reg = await navigator.serviceWorker.ready
      }
      const existing = await reg.pushManager.getSubscription()
      const sub = existing || await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(keyJson.publicKey),
      })
      await fetch('/api/notifications/push/subscribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
        body: JSON.stringify({ subscription: sub.toJSON(), label: (navigator.platform || 'Browser') + ' (' + window.location.hostname + ')' }),
      })
    }
    catch {}
    finally {
      await syncDrawerPushButton()
    }
  }

  async function loadNotificationDrawer() {
    const toggle = document.getElementById('nav-notif-toggle')
    const list = document.getElementById('nav-notif-list')
    const attn = document.getElementById('nav-notif-attention')
    if (!toggle || !list) return
    try {
      const res = await fetch('/api/notifications?limit=12', { headers: { Accept: 'application/json' } })
      if (!res.ok) return
      const data = await res.json()
      updateBellBadge(data.unreadCount || 0)

      if (attn) {
        attn.textContent = ''
        const holdings = (data.attention && Array.isArray(data.attention.holdings)) ? data.attention.holdings : []
        if (holdings.length > 0) {
          attn.hidden = false
          const heading = document.createElement('p')
          heading.className = 'nav-notif-attn-title'
          heading.textContent = toggle.getAttribute('data-label-attention') || 'Needs attention'
          attn.appendChild(heading)
          holdings.slice(0, 3).forEach((h) => {
            const row = document.createElement('div')
            row.className = 'nav-notif-attn-row'
            const name = document.createElement('strong')
            name.textContent = h.farmName
            row.appendChild(name)
            const links = document.createElement('span')
            links.className = 'nav-notif-attn-links'
            if (h.openFindings > 0) {
              const a = document.createElement('a')
              a.href = h.highFindings > 0 && h.highDetectionsHref ? h.highDetectionsHref : h.detectionsHref
              a.textContent = h.highFindings > 0
                ? `${h.openFindings} (${h.highFindings} high)`
                : `${h.openFindings} ${toggle.getAttribute('data-label-open-findings') || 'findings'}`
              links.appendChild(a)
            }
            if (h.openIncidents > 0) {
              const a = document.createElement('a')
              a.href = h.securityHref
              a.textContent = `${h.openIncidents} ${toggle.getAttribute('data-label-open-security') || 'security'}`
              links.appendChild(a)
            }
            row.appendChild(links)
            attn.appendChild(row)
          })
        }
        else {
          attn.hidden = true
        }
      }

      list.textContent = ''
      const items = Array.isArray(data.items) ? data.items : []
      if (items.length === 0) {
        const li = document.createElement('li')
        li.className = 'nav-notif-empty'
        li.textContent = toggle.getAttribute('data-label-empty') || 'No notifications yet.'
        list.appendChild(li)
      }
      else {
        items.forEach((item) => {
          const li = document.createElement('li')
          li.className = 'nav-notif-item' + (item.readAt === null ? ' is-unread' : '')
          const top = document.createElement('div')
          top.className = 'nav-notif-item-top'
          const link = document.createElement('a')
          link.href = (item.href && String(item.href).startsWith('/') && !String(item.href).startsWith('//')) ? item.href : '/dashboard/notifications'
          link.className = 'nav-notif-item-title'
          link.textContent = item.title
          top.appendChild(link)
          if (item.readAt === null) {
            const readBtn = document.createElement('button')
            readBtn.type = 'button'
            readBtn.className = 'nav-notif-link-btn'
            readBtn.textContent = toggle.getAttribute('data-label-mark-read') || 'Mark read'
            readBtn.addEventListener('click', async () => {
              await fetch('/api/notifications/read', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
                body: JSON.stringify({ id: item.id }),
              })
              loadNotificationDrawer()
            })
            top.appendChild(readBtn)
          }
          li.appendChild(top)
          if (item.body) {
            const p = document.createElement('p')
            p.className = 'nav-notif-item-body'
            p.textContent = item.body
            li.appendChild(p)
          }
          list.appendChild(li)
        })
      }
      await syncDrawerPushButton()
    }
    catch {}
  }

  function setNotifDrawerOpen(open) {
    const toggle = document.getElementById('nav-notif-toggle')
    const drawer = document.getElementById('nav-notif-drawer')
    if (!toggle || !drawer) return
    drawer.hidden = !open
    toggle.setAttribute('aria-expanded', open ? 'true' : 'false')
    if (open) loadNotificationDrawer()
  }

  function bindNotificationBell() {
    const toggle = document.getElementById('nav-notif-toggle')
    const drawer = document.getElementById('nav-notif-drawer')
    if (!toggle || !drawer) return
    if (toggle.dataset.notifBound !== '1') {
      toggle.dataset.notifBound = '1'
      toggle.addEventListener('click', (event) => {
        event.stopPropagation()
        setNotifDrawerOpen(drawer.hidden)
      })
      const markAll = document.getElementById('nav-notif-mark-all')
      if (markAll) {
        markAll.addEventListener('click', async () => {
          await fetch('/api/notifications/read', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
            body: JSON.stringify({ all: true }),
          })
          loadNotificationDrawer()
        })
      }
      const pushBtn = document.getElementById('nav-notif-push-btn')
      if (pushBtn) {
        pushBtn.addEventListener('click', enablePushFromDrawer)
      }
      const soundBtn = document.getElementById('nav-notif-sound-btn')
      if (soundBtn) {
        soundBtn.addEventListener('click', () => {
          try {
            const next = window.localStorage.getItem('of-alert-sound') === '1' ? '0' : '1'
            window.localStorage.setItem('of-alert-sound', next)
            syncSoundButton()
            if (next === '1') playAlertChime()
          }
          catch {}
        })
        syncSoundButton()
      }
    }
    if (!document.documentElement.dataset.notifGlobalBound) {
      document.documentElement.dataset.notifGlobalBound = '1'
      document.addEventListener('click', (event) => {
        const wrap = document.querySelector('.nav-notif-wrap')
        const d = document.getElementById('nav-notif-drawer')
        if (!wrap || !d || d.hidden) return
        if (event.target instanceof Node && !wrap.contains(event.target))
          setNotifDrawerOpen(false)
      })
      document.addEventListener('keydown', (event) => {
        if (event.altKey && !event.ctrlKey && !event.metaKey && event.key.toLowerCase() === 'n') {
          const d = document.getElementById('nav-notif-drawer')
          if (d) {
            event.preventDefault()
            setNotifDrawerOpen(d.hidden)
          }
          return
        }
        if (event.key !== 'Escape') return
        const d = document.getElementById('nav-notif-drawer')
        if (d && !d.hidden) {
          setNotifDrawerOpen(false)
          const t = document.getElementById('nav-notif-toggle')
          if (t && typeof t.focus === 'function') t.focus()
        }
      })
    }
  }

  function bindLiveHoldingToasts() {
    if (typeof EventSource === 'undefined') return
    const host = document.querySelector('[data-live-farm]')
    const farmId = host ? (host.getAttribute('data-live-farm') || '').trim() : ''
    if (!farmId) {
      if (notifEventSource) {
        notifEventSource.close()
        notifEventSource = null
        notifEventSourceFarm = ''
      }
      return
    }
    if (notifEventSource && notifEventSourceFarm === farmId) return
    if (notifEventSource) notifEventSource.close()
    notifEventSourceFarm = farmId
    try {
      const es = new EventSource(`/api/stream/holding?farm=${encodeURIComponent(farmId)}&lang=${encodeURIComponent(document.documentElement.lang || 'en')}`)
      notifEventSource = es
      es.addEventListener('notification.created', (ev) => {
        try {
          const data = JSON.parse(ev.data || '{}')
          showLiveToast(data.title, data.body, data.href, data.severity)
          if (data.severity === 'critical' || data.severity === 'high') playAlertChime()
          const badge = document.getElementById('nav-notif-badge')
          const current = badge ? Number(badge.textContent || '0') : 0
          updateBellBadge(current + 1)
        }
        catch {}
      })
      es.addEventListener('live_activity.updated', (ev) => {
        try {
          const data = JSON.parse(ev.data || '{}')
          applyLiveActivityEvent(data)
        }
        catch {}
      })
    }
    catch {}
  }

  function bindNotificationInboxFilter() {
    const input = document.getElementById('notif-inbox-filter')
    const list = document.querySelector('.notif-inbox-list')
    if (!input || !list || input.dataset.filterBound === '1') return
    input.dataset.filterBound = '1'
    input.addEventListener('input', () => {
      const q = (input.value || '').trim().toLowerCase()
      list.querySelectorAll('.notif-row').forEach((row) => {
        const text = (row.textContent || '').toLowerCase()
        row.hidden = Boolean(q) && !text.includes(q)
      })
    })
  }

  function bindKeyboardShortcutsModal() {
    const modal = document.getElementById('of-shortcuts-modal')
    const closeBtn = document.getElementById('of-shortcuts-close')
    if (!modal) return
    const setOpen = (open) => {
      modal.hidden = !open
      if (open && closeBtn && typeof closeBtn.focus === 'function')
        closeBtn.focus()
    }
    if (closeBtn && !closeBtn.dataset.shortcutsBound) {
      closeBtn.dataset.shortcutsBound = '1'
      closeBtn.addEventListener('click', () => setOpen(false))
    }
    if (!modal.dataset.shortcutsBackdropBound) {
      modal.dataset.shortcutsBackdropBound = '1'
      modal.addEventListener('click', (event) => {
        if (event.target === modal) setOpen(false)
      })
    }
    if (!document.documentElement.dataset.shortcutsGlobalBound) {
      document.documentElement.dataset.shortcutsGlobalBound = '1'
      document.addEventListener('keydown', (event) => {
        const active = document.activeElement
        const typing = active && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA' || active.tagName === 'SELECT' || active.isContentEditable)
        if (event.key === 'Escape' && !modal.hidden) {
          event.preventDefault()
          setOpen(false)
          return
        }
        if (typing || event.metaKey || event.ctrlKey || event.altKey)
          return
        if (event.key === '?') {
          event.preventDefault()
          setOpen(modal.hidden)
        }
        else if (event.key === '/') {
          const filter = document.getElementById('notif-inbox-filter') || document.getElementById('support-user-filter')
          if (filter && typeof filter.focus === 'function') {
            event.preventDefault()
            filter.focus()
          }
        }
      })
    }
  }

  function bindOfflineStatusBar() {
    const sync = () => {
      const bar = document.getElementById('of-offline-bar')
      if (!bar) return
      bar.hidden = typeof navigator === 'undefined' || navigator.onLine !== false
    }
    sync()
    if (!document.documentElement.dataset.offlineBound) {
      document.documentElement.dataset.offlineBound = '1'
      window.addEventListener('online', sync)
      window.addEventListener('offline', sync)
    }
  }

  // A link such as /dashboard/flights#book may point at a closed fold, or into
  // one. Without this the page opens and nothing seems to happen.
  function openLinkedFold() {
    const id = decodeURIComponent(location.hash.slice(1))
    const target = id ? document.getElementById(id) : null
    if (!target) return
    let opened = false
    for (let fold = target.closest('details'); fold; fold = fold.parentElement?.closest('details')) {
      if (!fold.open) opened = true
      fold.open = true
    }
    if (opened) target.scrollIntoView({ block: 'start' })
  }
  window.addEventListener('hashchange', openLinkedFold)
  // The same link pressed twice changes no address, so no hashchange follows.
  document.addEventListener('click', (event) => {
    const link = event.target instanceof Element ? event.target.closest('a[href*="#"]') : null
    if (link && link.hash && link.hash === location.hash && link.pathname === location.pathname) openLinkedFold()
  })

  // STX can keep the header mounted while replacing the page below it.
  // Resolve the most specific visible workspace destination on each visit.
  function syncWorkspace() {
    const nav = document.querySelector('.site-nav[data-signed-in]')
    if (!nav) return
    const pathOf = url => new URL(url, location.href).pathname.replace(/^\/(de|nl)(?=\/|$)/, '').replace(/\/$/, '')
    const path = pathOf(location.href)
    const section = path === '/following' ? '/farms' : path
    const links = Array.from(nav.querySelectorAll('.nav-scroll a.nav-link'))
    let active = null
    for (const link of links) {
      link.removeAttribute('aria-current')
      const target = pathOf(link.href)
      if (section === target || section.startsWith(target + '/')) {
        if (!active || target.length > pathOf(active.href).length) active = link
      }
    }
    if (!active && /^\/dashboard(?:\/|$)/.test(section)) active = links.find(link => pathOf(link.href) === '/dashboard/admin')
    if (active) active.setAttribute('aria-current', 'page')
    const profile = nav.querySelector('.nav-profile')
    if (profile) {
      profile.open = false
      const summary = profile.querySelector('summary')
      if (section === '/account') summary.setAttribute('aria-current', 'page')
      else summary.removeAttribute('aria-current')
    }
  }

  document.addEventListener('click', (event) => {
    const profile = document.querySelector('.nav-profile[open]')
    if (profile && !profile.contains(event.target)) profile.open = false
  })
  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return
    const profile = document.querySelector('.nav-profile[open]')
    if (!profile) return
    profile.open = false
    profile.querySelector('summary').focus()
  })
  window.addEventListener('popstate', syncWorkspace)

  function bindPasswordToggles() {
    const showLabel = document.body.getAttribute('data-show-password') || 'Show'
    const hideLabel = document.body.getAttribute('data-hide-password') || 'Hide'
    document.querySelectorAll('input[type="password"]').forEach((input) => {
      if (!(input instanceof HTMLInputElement) || input.dataset.pwBound === '1') return
      const parent = input.parentNode
      if (!parent) return
      input.dataset.pwBound = '1'
      const wrap = document.createElement('span')
      wrap.className = 'of-pw-wrap'
      parent.insertBefore(wrap, input)
      wrap.appendChild(input)
      const btn = document.createElement('button')
      btn.type = 'button'
      btn.className = 'of-pw-toggle'
      btn.setAttribute('aria-pressed', 'false')
      btn.setAttribute('aria-label', showLabel)
      btn.textContent = showLabel
      btn.addEventListener('click', () => {
        const revealed = input.type === 'text'
        input.type = revealed ? 'password' : 'text'
        btn.setAttribute('aria-pressed', revealed ? 'false' : 'true')
        btn.setAttribute('aria-label', revealed ? showLabel : hideLabel)
        btn.textContent = revealed ? showLabel : hideLabel
        input.focus()
      })
      wrap.appendChild(btn)
    })
  }

  function scoreNewPassword(pw) {
    if (!pw) return 0
    let score = 0
    if (pw.length >= 8) score++
    if (pw.length >= 12) score++
    if (/[a-z]/.test(pw) && /[A-Z]/.test(pw)) score++
    if (/[0-9]/.test(pw) && /[^A-Za-z0-9]/.test(pw)) score++
    return Math.max(1, Math.min(4, score))
  }

  function bindPasswordAssist() {
    const body = document.body
    const labels = [
      '',
      body.getAttribute('data-pw-weak') || 'Too short',
      body.getAttribute('data-pw-fair') || 'Fair',
      body.getAttribute('data-pw-good') || 'Good',
      body.getAttribute('data-pw-strong') || 'Strong',
    ]
    const matchText = body.getAttribute('data-pw-match') || 'Passwords match'
    const mismatchText = body.getAttribute('data-pw-mismatch') || 'Passwords do not match'

    document.querySelectorAll('form').forEach((form) => {
      if (!(form instanceof HTMLFormElement) || form.dataset.pwAssistBound === '1') return
      const newPw = form.querySelector('input[name="password"][autocomplete="new-password"]')
      if (!(newPw instanceof HTMLInputElement)) return
      form.dataset.pwAssistBound = '1'

      const anchor = newPw.closest('.of-pw-wrap') || newPw
      const meter = document.createElement('div')
      meter.className = 'of-pw-meter'
      meter.hidden = true
      const bars = document.createElement('span')
      bars.className = 'of-pw-bars'
      bars.setAttribute('aria-hidden', 'true')
      for (let i = 0; i < 4; i++) {
        const bar = document.createElement('span')
        bar.className = 'of-pw-bar'
        bars.appendChild(bar)
      }
      const label = document.createElement('span')
      label.className = 'of-pw-label'
      label.setAttribute('aria-live', 'polite')
      meter.append(bars, label)
      anchor.insertAdjacentElement('afterend', meter)

      const confirmPw = form.querySelector('input[name="password_confirmation"]')
      let matchEl = null
      if (confirmPw instanceof HTMLInputElement) {
        const cAnchor = confirmPw.closest('.of-pw-wrap') || confirmPw
        matchEl = document.createElement('span')
        matchEl.className = 'of-pw-match'
        matchEl.setAttribute('aria-live', 'polite')
        matchEl.hidden = true
        cAnchor.insertAdjacentElement('afterend', matchEl)
      }

      const update = () => {
        const val = newPw.value
        if (!val) {
          meter.hidden = true
        }
        else {
          const level = val.length < 8 ? 1 : scoreNewPassword(val)
          meter.hidden = false
          meter.dataset.level = String(level)
          label.textContent = labels[level] || ''
        }
        if (confirmPw instanceof HTMLInputElement && matchEl) {
          if (!confirmPw.value) {
            matchEl.hidden = true
          }
          else {
            const ok = confirmPw.value === val
            matchEl.hidden = false
            matchEl.classList.toggle('is-ok', ok)
            matchEl.classList.toggle('is-bad', !ok)
            matchEl.textContent = ok ? matchText : mismatchText
          }
        }
      }
      newPw.addEventListener('input', update)
      if (confirmPw instanceof HTMLInputElement) confirmPw.addEventListener('input', update)
    })
  }

  function bindDismissibleBanners() {
    const dismissLabel = document.body.getAttribute('data-dismiss-notice') || 'Dismiss message'
    document.querySelectorAll('.console-banner').forEach((banner) => {
      if (!(banner instanceof HTMLElement) || banner.dataset.dismissBound === '1') return
      if (banner.closest('noscript') || banner.hasAttribute('data-sticky')) return
      banner.dataset.dismissBound = '1'
      banner.classList.add('is-dismissible')
      const btn = document.createElement('button')
      btn.type = 'button'
      btn.className = 'console-banner-close'
      btn.setAttribute('aria-label', dismissLabel)
      btn.setAttribute('title', dismissLabel)
      btn.textContent = '×'
      btn.addEventListener('click', () => {
        banner.hidden = true
      })
      banner.appendChild(btn)
    })
  }

  function bindCopyButtons() {
    document.querySelectorAll('[data-copy-text]').forEach((btn) => {
      if (!(btn instanceof HTMLElement) || btn.dataset.copyBound === '1') return
      btn.dataset.copyBound = '1'
      const original = btn.textContent || ''
      btn.addEventListener('click', () => {
        const text = btn.getAttribute('data-copy-text') || ''
        if (!text || !navigator.clipboard?.writeText) return
        navigator.clipboard.writeText(text).then(() => {
          const done = btn.getAttribute('data-copy-done') || 'Copied'
          btn.textContent = done
          setTimeout(() => {
            btn.textContent = original
          }, 2200)
        }).catch(() => {})
      })
    })
  }

  function bindRememberedFields() {
    const inputs = Array.from(document.querySelectorAll('input[data-remember-field]'))
      .filter(el => el instanceof HTMLInputElement)
    if (!inputs.length) return
    const syncGroup = (key, value) => {
      try {
        if (value) sessionStorage.setItem(`of:${key}`, value)
      }
      catch {}
      inputs.forEach((other) => {
        if (other.getAttribute('data-remember-field') === key && other.value !== value) {
          other.value = value
        }
      })
    }
    inputs.forEach((input) => {
      if (input.dataset.rememberBound === '1') return
      input.dataset.rememberBound = '1'
      const key = input.getAttribute('data-remember-field') || ''
      if (!key) return
      try {
        const saved = sessionStorage.getItem(`of:${key}`)
        if (saved && !input.value) input.value = saved
      }
      catch {}
      input.addEventListener('input', () => syncGroup(key, input.value))
    })
  }

  function formatUploadSize(bytes) {
    if (!bytes) return ''
    if (bytes < 1024) return `${bytes} B`
    if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`
    const mb = bytes / 1024 / 1024
    return `${mb.toFixed(mb < 10 ? 1 : 0)} MB`
  }

  function bindFileUploads() {
    document.querySelectorAll('[data-file-upload]').forEach((root) => {
      if (!(root instanceof HTMLElement) || root.dataset.uploadBound === '1') return
      root.dataset.uploadBound = '1'
      const input = root.querySelector('[data-file-upload-input]')
      const zone = root.querySelector('[data-file-drop-zone]')
      const dropLabel = root.querySelector('[data-file-drop-label]')
      const preview = root.querySelector('[data-file-preview]')
      const thumb = root.querySelector('[data-file-thumb]')
      const icon = root.querySelector('[data-file-icon]')
      const nameEl = root.querySelector('[data-file-name]')
      const metaEl = root.querySelector('[data-file-meta]')
      const clearBtn = root.querySelector('[data-file-clear]')
      const hiddenPhoto = root.querySelector('input[type="hidden"]')
      const statusEl = root.querySelector('[data-photo-status]')
      if (!(input instanceof HTMLInputElement)) return

      let thumbUrl = ''
      const revoke = () => {
        if (thumbUrl) {
          URL.revokeObjectURL(thumbUrl)
          thumbUrl = ''
        }
      }

      const render = () => {
        revoke()
        const file = input.files && input.files[0] ? input.files[0] : null
        if (!file) {
          if (preview instanceof HTMLElement) preview.hidden = true
          if (thumb instanceof HTMLImageElement) { thumb.src = ''; thumb.hidden = true }
          if (icon instanceof HTMLElement) icon.hidden = false
          if (nameEl) nameEl.textContent = ''
          if (metaEl) metaEl.textContent = ''
          return
        }
        if (preview instanceof HTMLElement) preview.hidden = false
        if (nameEl) nameEl.textContent = file.name
        if (metaEl) metaEl.textContent = formatUploadSize(file.size)
        const isImage = (file.type || '').startsWith('image/') || /\.(?:png|jpe?g|gif|webp|avif|heic)$/i.test(file.name)
        if (isImage && thumb instanceof HTMLImageElement && typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
          thumbUrl = URL.createObjectURL(file)
          thumb.src = thumbUrl
          thumb.hidden = false
          if (icon instanceof HTMLElement) icon.hidden = true
        }
        else {
          if (thumb instanceof HTMLImageElement) { thumb.src = ''; thumb.hidden = true }
          if (icon instanceof HTMLElement) icon.hidden = false
        }
      }

      input.addEventListener('change', render)

      if (zone instanceof HTMLElement) {
        zone.addEventListener('dragover', (event) => {
          event.preventDefault()
          zone.classList.add('is-dragover')
          if (dropLabel instanceof HTMLElement && dropLabel.dataset.active) {
            dropLabel.textContent = dropLabel.dataset.active
          }
        })
        const leave = () => {
          zone.classList.remove('is-dragover')
          if (dropLabel instanceof HTMLElement && dropLabel.dataset.default) {
            dropLabel.textContent = dropLabel.dataset.default
          }
        }
        zone.addEventListener('dragleave', leave)
        zone.addEventListener('drop', (event) => {
          event.preventDefault()
          leave()
          const dropped = event.dataTransfer && event.dataTransfer.files
          if (!dropped || !dropped.length || typeof DataTransfer === 'undefined') return
          const dt = new DataTransfer()
          dt.items.add(dropped[0])
          input.files = dt.files
          input.dispatchEvent(new Event('change', { bubbles: true }))
        })
      }

      if (clearBtn instanceof HTMLButtonElement) {
        clearBtn.addEventListener('click', () => {
          input.value = ''
          if (hiddenPhoto instanceof HTMLInputElement) hiddenPhoto.value = ''
          if (statusEl instanceof HTMLElement) statusEl.textContent = ''
          render()
          input.dispatchEvent(new Event('change', { bubbles: true }))
        })
      }

      render()
    })
  }

  function bindTextareaCounters() {
    document.querySelectorAll('textarea[minlength], textarea[maxlength]').forEach((area) => {
      if (!(area instanceof HTMLTextAreaElement) || area.dataset.charCountBound === '1') return
      if (area.hasAttribute('data-no-char-count') || area.classList.contains('font-mono')) return
      const min = Number(area.getAttribute('minlength') || 0)
      const max = Number(area.getAttribute('maxlength') || 0)
      if (!min && !max) return
      area.dataset.charCountBound = '1'
      const counter = document.createElement('span')
      counter.className = 'of-char-count'
      counter.setAttribute('aria-live', 'polite')
      area.insertAdjacentElement('afterend', counter)
      const render = (focused) => {
        const len = area.value.length
        const show = min > 0 || focused || len > 0
        counter.hidden = !show
        if (!show) return
        if (min > 0 && len < min) {
          counter.textContent = `${len} / ${min}+`
          counter.classList.toggle('is-short', len > 0)
          counter.classList.remove('is-near', 'is-full')
        }
        else if (max > 0) {
          counter.textContent = `${len} / ${max}`
          counter.classList.remove('is-short')
          counter.classList.toggle('is-full', len >= max)
          counter.classList.toggle('is-near', len >= Math.floor(max * 0.85) && len < max)
        }
        else {
          counter.textContent = `${len}`
          counter.classList.remove('is-short', 'is-near', 'is-full')
        }
      }
      area.addEventListener('input', () => render(true))
      area.addEventListener('focus', () => render(true))
      area.addEventListener('blur', () => render(false))
      render(false)
    })
  }

  let unsavedGuardInstalled = false
  function bindUnsavedFormGuards() {
    document.querySelectorAll('form[data-warn-unsaved]').forEach((form) => {
      if (!(form instanceof HTMLFormElement) || form.dataset.unsavedBound === '1') return
      form.dataset.unsavedBound = '1'
      const markDirty = () => { form.dataset.unsavedDirty = '1' }
      form.addEventListener('input', markDirty)
      form.addEventListener('change', markDirty)
      form.addEventListener('submit', () => { delete form.dataset.unsavedDirty })
    })
    if (!unsavedGuardInstalled) {
      unsavedGuardInstalled = true
      window.addEventListener('beforeunload', (event) => {
        if (!document.querySelector('form[data-warn-unsaved][data-unsaved-dirty="1"]')) return
        event.preventDefault()
        event.returnValue = ''
      })
    }
  }

  function initChrome() {
    syncWorkspace()
    setMobileNavOpen(false)
    openLinkedFold()
    bindMobileMenu()
    bindMegaMenus()
    bindConfirmDialog()
    bindPasswordToggles()
    bindPasswordAssist()
    bindDismissibleBanners()
    bindCopyButtons()
    bindRememberedFields()
    bindFileUploads()
    bindTextareaCounters()
    bindUnsavedFormGuards()
    bindNotificationBell()
    bindNotificationInboxFilter()
    bindKeyboardShortcutsModal()
    bindOfflineStatusBar()
    bindCommandPalette()
    bindSupportViewFilter()
    bindLiveHoldingToasts()
    syncLiveActivityTimers()
    const initialBadge = document.getElementById('nav-notif-badge')
    if (initialBadge && !initialBadge.classList.contains('hidden'))
      updateBellBadge(Number(initialBadge.textContent || '0'))
    labelThemeToggle()
    bindScrollTopButton()
    bindHeaderScroll()
    centerActiveMobileNav()
    bindEdgeFades()
    bindHerdMaps()
    registerFieldServiceWorkerOnce()
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initChrome)
  else initChrome()
  document.addEventListener('stx:load', initChrome)
  window.addEventListener('stx:navigate', initChrome)
})()
