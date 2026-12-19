/**
 * Client-side progressive enhancement for `/playground/security`:
 * one-click chain-of-custody Evidence JSON manifest download and PNG map snapshot.
 */

export function mountSecurityPlayground(): () => void {
  if (typeof document === 'undefined' || typeof window === 'undefined')
    return () => {}

  const deck = document.querySelector<HTMLElement>('[data-security-deck="1"]')
  if (!deck)
    return () => {}

  const cleanups: (() => void)[] = []
  const on = (el: EventTarget | null, event: string, handler: EventListener) => {
    if (!el)
      return
    el.addEventListener(event, handler)
    cleanups.push(() => el.removeEventListener(event, handler))
  }

  const jsonBtn = deck.querySelector<HTMLButtonElement>('[data-security-download-json]')
  const pngBtn = deck.querySelector<HTMLButtonElement>('[data-security-download-png]')
  const slug = deck.dataset.securitySlug || 'security-scenario'

  on(jsonBtn, 'click', () => {
    const script = deck.querySelector<HTMLScriptElement>('script[data-security-audit="1"]')
    if (!script?.textContent)
      return
    try {
      const parsed = JSON.parse(script.textContent)
      const blob = new Blob([`${JSON.stringify(parsed, null, 2)}\n`], { type: 'application/json' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `openfarming-security-${slug}-evidence.json`
      document.body.appendChild(a)
      a.click()
      a.remove()
      window.setTimeout(() => URL.revokeObjectURL(url), 1000)
    }
    catch {}
  })

  on(pngBtn, 'click', () => {
    const svg = deck.querySelector<SVGSVGElement>('svg')
    if (!svg || !pngBtn || pngBtn.disabled)
      return
    pngBtn.disabled = true
    pngBtn.setAttribute('aria-busy', 'true')
    const finishPng = () => {
      pngBtn.disabled = false
      pngBtn.removeAttribute('aria-busy')
    }
    try {
      const clone = svg.cloneNode(true) as SVGSVGElement
      clone.setAttribute('width', '1280')
      clone.setAttribute('height', '800')
      const srcEls = svg.querySelectorAll('*')
      const dstEls = clone.querySelectorAll('*')
      const skipTags = new Set(['defs', 'clipPath', 'linearGradient', 'radialGradient', 'stop', 'title', 'desc'])
      for (let i = 0; i < srcEls.length && i < dstEls.length; i++) {
        if (skipTags.has(srcEls[i]!.tagName))
          continue
        const cs = window.getComputedStyle(srcEls[i]!)
        const dst = dstEls[i] as SVGElement
        if (cs.fill)
          dst.style.fill = cs.fill
        if (cs.stroke)
          dst.style.stroke = cs.stroke
        if (cs.strokeWidth)
          dst.style.strokeWidth = cs.strokeWidth
        if (cs.strokeDasharray && cs.strokeDasharray !== 'none')
          dst.style.strokeDasharray = cs.strokeDasharray
        if (cs.opacity)
          dst.style.opacity = cs.opacity
        if (cs.fontSize)
          dst.style.fontSize = cs.fontSize
        if (cs.fontFamily)
          dst.style.fontFamily = cs.fontFamily
        if (cs.fontWeight)
          dst.style.fontWeight = cs.fontWeight
      }
      const rootStyle = window.getComputedStyle(document.documentElement)
      const mapBg = rootStyle.getPropertyValue('--map-bg').trim()
      const isDark = document.documentElement.classList.contains('dark')
      const fallbackBg = mapBg || (isDark ? '#101610' : '#eef2e7')
      const deckBg = window.getComputedStyle(deck).backgroundColor
      const bg = deckBg && deckBg !== 'rgba(0, 0, 0, 0)' && deckBg !== 'transparent' ? deckBg : fallbackBg
      const serialized = new XMLSerializer().serializeToString(clone)
      const svgBlob = new Blob([serialized], { type: 'image/svg+xml;charset=utf-8' })
      const svgUrl = URL.createObjectURL(svgBlob)
      const img = new Image()
      img.onload = () => {
        const canvas = document.createElement('canvas')
        canvas.width = 1280
        canvas.height = 800
        const ctx = canvas.getContext('2d')
        if (ctx) {
          ctx.fillStyle = bg
          ctx.fillRect(0, 0, 1280, 800)
          ctx.drawImage(img, 0, 0, 1280, 800)
          canvas.toBlob((blob) => {
            if (blob) {
              const url = URL.createObjectURL(blob)
              const a = document.createElement('a')
              a.href = url
              a.download = `openfarming-security-${slug}.png`
              document.body.appendChild(a)
              a.click()
              a.remove()
              window.setTimeout(() => URL.revokeObjectURL(url), 1000)
            }
            finishPng()
          }, 'image/png')
        }
        else {
          finishPng()
        }
        URL.revokeObjectURL(svgUrl)
      }
      img.onerror = () => {
        URL.revokeObjectURL(svgUrl)
        finishPng()
      }
      img.src = svgUrl
    }
    catch {
      finishPng()
    }
  })

  return () => {
    for (const fn of cleanups)
      fn()
  }
}
