/**
 * Small browser-side DOM helpers shared by authenticated console views so
 * `.stx` `<script client>` blocks never touch `document` or `window` directly.
 */

export function readSecurityStreamFarmId(): string {
  if (typeof document === 'undefined')
    return ''
  const host = document.querySelector<HTMLElement>('[data-security-stream-farm]')
  return String(host?.dataset.securityStreamFarm ?? '').trim()
}

export function confirmFormSubmission(form: HTMLFormElement | null): boolean {
  if (!form)
    return false
  const message = String(form.dataset.confirm ?? '').trim()
  if (!message)
    return true
  if (typeof globalThis.confirm !== 'function')
    return true
  return globalThis.confirm(message)
}
