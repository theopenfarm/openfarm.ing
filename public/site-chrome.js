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

  const desktopMegaQuery = typeof window.matchMedia === 'function' ? window.matchMedia('(min-width: 1120px)') : null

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
    const icon = toggle.querySelector('i')
    if (icon) {
      icon.classList.toggle('i-hugeicons-cancel-01', open)
      icon.classList.toggle('i-hugeicons-menu-01', !open)
    }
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

  // Close mobile utility sheet on outside click.
  document.addEventListener('click', (event) => {
    const header = document.querySelector('.site-nav')
    if (!header || header.getAttribute('data-mobile-nav-open') !== 'true') return
    if (event.target instanceof Node && !header.contains(event.target)) {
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
  document.addEventListener('submit', (event) => {
    const form = event.target
    if (!(form instanceof HTMLFormElement)) return
    // A form with its own submit handler has asked already and sent the
    // request itself; asking again here would be a second, inert prompt.
    if (event.defaultPrevented) return
    const msg = form.getAttribute('data-confirm')
    if (msg && !window.confirm(msg)) {
      event.preventDefault()
    }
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
    if (window.matchMedia && window.matchMedia('(max-width: 1119px)').matches) {
      const nav = document.querySelector('.site-nav .nav-scroll')
      scrollCenter(nav ? nav.querySelector('.nav-link[aria-current="page"]') : null)
    }
    if (window.matchMedia && window.matchMedia('(max-width: 767px)').matches) {
      const rail = document.querySelector('.console-rail')
      scrollCenter(rail ? rail.querySelector('.rail-item.is-active') : null)
    }
  }

  // Fade only the side of a sideways list that has more to show.
  function bindEdgeFades() {
    document.querySelectorAll('.console-rail, .nav-scroll, .mobile-chip-rail, .rail').forEach((list) => {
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

  function initChrome() {
    setMobileNavOpen(false)
    bindMobileMenu()
    bindMegaMenus()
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
