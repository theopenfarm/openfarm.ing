import { copyText } from './console-helpers'

/**
 * Client-side progressive enhancement for `/trees/[slug]`:
 * - One-click copy of the public shareable tree profile URL
 * - One-click print for the adopter's tree adoption certificate
 *
 * Lives in `resources/functions/` so `.stx` templates stay free of direct
 * `document` / `window` references.
 */
export function mountTreeProfileActions(): () => void {
  if (typeof document === 'undefined')
    return () => {}

  const cleanups: Array<() => void> = []

  document.querySelectorAll<HTMLButtonElement>('[data-copy-tree-url]').forEach((button) => {
    const onClick = async () => {
      const target = button.dataset.copyTreeUrl || (typeof location !== 'undefined' ? location.href : '')
      if (!target)
        return
      const outcome = await copyText(target)
      if (outcome !== 'copied')
        return
      const original = button.dataset.labelDefault || button.textContent || ''
      const copied = button.dataset.labelCopied || original
      button.dataset.labelDefault = original
      button.textContent = copied
      setTimeout(() => {
        button.textContent = original
      }, 2200)
    }
    button.addEventListener('click', onClick)
    cleanups.push(() => button.removeEventListener('click', onClick))
  })

  document.querySelectorAll<HTMLButtonElement>('[data-print-certificate]').forEach((button) => {
    const onClick = () => {
      if (typeof window !== 'undefined' && typeof window.print === 'function')
        window.print()
    }
    button.addEventListener('click', onClick)
    cleanups.push(() => button.removeEventListener('click', onClick))
  })

  return () => {
    for (const dispose of cleanups)
      dispose()
  }
}
