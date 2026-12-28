/**
 * Gives every email preview the height of its email, so none scrolls inside
 * the page, and the light or dark look the docs are set to. BunPress frames
 * them fully sandboxed, which hides both from the page.
 * The frame may count as this site here, and still runs no scripts, because
 * `docs/public/emails/` holds only what `scripts/build-email-previews.ts` wrote.
 * Without this script the frames keep the height in the stylesheet.
 *
 * `docs/guide/emails.md` loads it. Not `markdown.scripts` in `config/docs.ts`:
 * setting that drops BunPress's own scripts, the dark mode button among them.
 */
(function () {
  const DARK = '(prefers-color-scheme: dark)'

  function fit(frame) {
    const page = frame.contentDocument
    if (!page || !page.body || !page.body.childElementCount)
      return
    // Browsers disagree on whether a frame follows the page's theme or the system's.
    const styles = page.querySelector('style')
    if (styles) {
      styles.dataset.sent ||= styles.textContent
      const css = styles.dataset.sent.replace(DARK, document.documentElement.classList.contains('dark') ? 'all' : 'not all')
      if (styles.textContent !== css)
        styles.textContent = css
    }
    frame.style.height = `${Math.ceil(page.body.getBoundingClientRect().height)}px`
  }

  for (const sealed of document.querySelectorAll('iframe.bp-email-rendered[src*="/emails/"]:not([data-fitted])')) {
    // A frame keeps the sandbox it began loading with, so a fresh one takes its place.
    const frame = sealed.cloneNode()
    frame.setAttribute('data-fitted', '')
    frame.setAttribute('sandbox', 'allow-same-origin')
    frame.addEventListener('load', () => fit(frame))
    sealed.replaceWith(frame)
  }

  const fitAll = () => document.querySelectorAll('iframe[data-fitted]').forEach(fit)
  window.addEventListener('resize', fitAll)
  new MutationObserver(fitAll).observe(document.documentElement, { attributes: true, attributeFilter: ['class'] })
})()
