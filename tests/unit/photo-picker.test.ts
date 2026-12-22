import { Buffer } from 'node:buffer'
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { join } from 'node:path'
import process from 'node:process'
import { readPhoto } from '../../app/Support/finding-photos'
import { findChrome, launchedBrowser } from '../e2e/besting'

/** The picker on a page of its own, with the script the site ships for it. */
const MARKUP = `<form><button type="submit">Send</button>
  <div data-photo-picker hidden>
    <input type="file" accept="image/*"><input type="hidden" name="photo" value="">
    <p data-photo-status data-reading="reading" data-ready="ready" data-failed="failed"></p>
  </div></form>`

interface Picked { shown: boolean, waited: boolean, status: string, usable: boolean, sent: string, original: number }

/**
 * Runs in the page: pick a file the way a person does, and wait until the
 * picker has made up its mind. The picture is 4000 by 3000 pixels of noise,
 * which compresses worse than any field does.
 */
async function pick(kind: 'picture' | 'notes'): Promise<Picked> {
  let file = new File(['no picture'], 'notes.jpg', { type: 'image/jpeg' })
  if (kind === 'picture') {
    const canvas = document.createElement('canvas')
    canvas.width = 4000
    canvas.height = 3000
    const pen = canvas.getContext('2d')!
    const image = pen.createImageData(4000, 3000)
    let seed = 7
    for (let i = 0; i < image.data.length; i++) {
      seed = (seed * 48271) % 2147483647
      image.data[i] = i % 4 === 3 ? 255 : seed & 255
    }
    pen.putImageData(image, 0, 0)
    const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.9))
    file = new File([blob!], 'field.jpg', { type: 'image/jpeg' })
  }
  const input = document.querySelector<HTMLInputElement>('input[type=file]')!
  const button = document.querySelector('button')!
  const status = document.querySelector('[data-photo-status]')!
  const files = new DataTransfer()
  files.items.add(file)
  input.files = files.files
  input.dispatchEvent(new Event('change'))
  const waited = button.disabled
  while (status.textContent === 'reading')
    await new Promise(resolve => setTimeout(resolve, 20))
  return {
    shown: !document.querySelector<HTMLElement>('[data-photo-picker]')!.hidden,
    waited,
    status: status.textContent ?? '',
    usable: !button.disabled,
    sent: document.querySelector<HTMLInputElement>('[name=photo]')!.value,
    original: file.size,
  }
}

describe('the photo picker of the findings page', () => {
  const chrome = findChrome()
  let server: ReturnType<typeof Bun.serve>

  beforeAll(async () => {
    const built = await Bun.build({ entrypoints: [join(process.cwd(), 'resources/functions/console-helpers.ts')], target: 'browser' })
    expect(built.success).toBe(true)
    const script = await built.outputs[0]!.text()
    server = Bun.serve({
      port: 0,
      hostname: '127.0.0.1',
      fetch: request => new URL(request.url).pathname === '/helpers.js'
        ? new Response(script, { headers: { 'Content-Type': 'text/javascript' } })
        : new Response(`<!doctype html>${MARKUP}<script type="module">import { mountPhotoPickers } from '/helpers.js'; mountPhotoPickers(); document.body.dataset.ready = 'yes'</script>`, { headers: { 'Content-Type': 'text/html' } }),
    })
  })

  afterAll(() => server.stop(true))

  it('has a browser to check with in CI', () => {
    if (process.env.CI)
      expect(chrome).not.toBeNull()
  })

  it.skipIf(!chrome)('makes a large picture small enough for the server, and says when it cannot open one', async () => {
    const session = await launchedBrowser()
    try {
      const page = await session.newPage()
      await page.goto(server.url.href)
      await page.waitForSelector('body[data-ready]')

      const large = await page.evaluate(pick, 'picture') as Picked
      expect(large).toMatchObject({ shown: true, waited: true, status: 'ready', usable: true })
      expect(large.original).toBeGreaterThan(3_000_000)
      const photo = readPhoto(large.sent)
      expect(photo, 'the server takes what the browser made').not.toBeNull()
      expect(Buffer.from(photo!).length).toBeGreaterThan(20_000)

      const broken = await page.evaluate(pick, 'notes') as Picked
      expect(broken).toMatchObject({ waited: true, status: 'failed', usable: true, sent: '' })
    }
    finally {
      await session.close()
    }
  }, 90_000)
})
