import { afterEach, describe, expect, test } from 'bun:test'
import { copyToClipboard } from '../../resources/functions/console-helpers'

const original = Object.getOwnPropertyDescriptor(globalThis, 'navigator')

function withClipboard(clipboard: unknown) {
  Object.defineProperty(globalThis, 'navigator', { value: { clipboard }, configurable: true, writable: true })
}

afterEach(() => {
  if (original)
    Object.defineProperty(globalThis, 'navigator', original)
  else
    delete (globalThis as { navigator?: unknown }).navigator
})

describe('copyToClipboard', () => {
  test('copies where the browser offers a clipboard', async () => {
    const written: string[] = []
    withClipboard({ writeText: async (text: string) => { written.push(text) } })
    expect(await copyToClipboard('tok_123')).toBe('copied')
    expect(written).toEqual(['tok_123'])
  })

  test('says the clipboard is unavailable on a page without one', async () => {
    withClipboard(undefined)
    expect(await copyToClipboard('tok_123')).toBe('unavailable')
  })

  test('says the copy failed when the browser refuses it', async () => {
    withClipboard({ writeText: async () => { throw new Error('denied') } })
    expect(await copyToClipboard('tok_123')).toBe('failed')
  })
})
