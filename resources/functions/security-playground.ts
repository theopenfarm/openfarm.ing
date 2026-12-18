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
    if (!svg)
      return
    try {
      const clone = svg.cloneNode(true) as SVGSVGElement
      clone.setAttribute('width', '1200')
      clone.setAttribute('height', '900')
      const serialized = new XMLSerializer().serializeToString(clone)
      const svgBlob = new Blob([serialized], { type: 'image/svg+xml;charset=utf-8' })
      const svgUrl = URL.createObjectURL(svgBlob)
      const img = new Image()
      img.onload = () => {
        const canvas = document.createElement('canvas')
        canvas.width = 1200
        canvas.height = 900
        const ctx = canvas.getContext('2d')
        if (ctx) {
          ctx.fillStyle = '#0f172a'
          ctx.fillRect(0, 0, 1200, 900)
          ctx.drawImage(img, 0, 0, 1200, 900)
          canvas.toBlob((blob) => {
            if (!blob)
              return
            const url = URL.createObjectURL(blob)
            const a = document.createElement('a')
            a.href = url
            a.download = `openfarming-security-${slug}.png`
            document.body.appendChild(a)
            a.click()
            a.remove()
            window.setTimeout(() => URL.revokeObjectURL(url), 1000)
          }, 'image/png')
        }
        URL.revokeObjectURL(svgUrl)
      }
      img.onerror = () => URL.revokeObjectURL(svgUrl)
      img.src = svgUrl
    }
    catch {}
  })

  return () => {
    for (const fn of cleanups)
      fn()
  }
}
