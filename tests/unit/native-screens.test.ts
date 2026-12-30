import { describe, expect, it } from 'bun:test'
import { join, resolve } from 'node:path'
import { compileNativeBundle } from '@stacksjs/stx/native'
import { mountNativeScreen, waitFor } from '@stacksjs/stx/native/testing'
import desktopConfig from '../../config/desktop'
import mobileConfig from '../../config/mobile'

const root = resolve(import.meta.dir, '../..')

const screensIn = (dir: string): Record<string, string> => Object.fromEntries(
  [...new Bun.Glob('*.stx').scanSync(join(root, 'resources/native', dir))].map(file => [file.replace('.stx', ''), join(root, 'resources/native', dir, file)]),
)

/** Bundle screens as the app builds do, template and script. It throws when a script does not parse. */
async function bundle(dir: string, initialScreen: string): Promise<string> {
  const compiled = await compileNativeBundle({ screens: screensIn(dir), initialScreen, minify: false, root })
  // Two reports are expected: the script leaving the template, and hover styles a phone has no use for.
  const problems = compiled.diagnostics.map(d => d.message).filter(m => m !== 'dropped-subtree: script' && !m.startsWith('web-only-class:'))
  expect(problems).toEqual([])
  return compiled.code
}

describe('native screens', () => {
  it('compiles every configured desktop screen', async () => {
    expect(Object.keys(screensIn('desktop')).sort()).toEqual([...desktopConfig.macos!.nativeScreens as string[]].sort())
    expect(await bundle('desktop', 'Main')).toContain('openfarm-main')
  }, 60_000)

  it('keeps the answer to a press in sight, however far the page is scrolled', async () => {
    const afterScrolling = async (path: string, end: string): Promise<string> => (await Bun.file(join(root, 'resources/native', path)).text()).split(end).pop()!
    // Every phone screen with a button that answers; More only opens other pages.
    for (const screen of Object.keys(screensIn('mobile')).filter(name => name !== 'More'))
      expect([screen, /@if\((?:banner|statusBanner|actionNotice|notice)\(\)\)/.test(await afterScrolling(`mobile/${screen}.stx`, '</scroll-view>'))]).toEqual([screen, true])
    expect(await afterScrolling('desktop/Main.stx', '</ScrollView>')).toContain('testID="page-message"')
  })

  it('compiles every configured mobile screen, and an abort that did not get through says so', async () => {
    expect(Object.keys(screensIn('mobile')).sort()).toEqual(Object.values(mobileConfig.ios.nativeScreens).sort())

    let aborts = 0
    const screen = mountNativeScreen(await bundle('mobile', 'Detections'), 'Herding', {
      platform: 'ios',
      capabilities: ['dialog'],
      storage: { 'openfarm.native.profiles.v1': JSON.stringify({ activeId: 'a', profiles: [{ id: 'a', name: 'A', url: 'https://openfarm.ing', token: 't', source: 'saved' }] }) },
      api: (path) => {
        if (path.endsWith('/abort')) {
          aborts++
          throw new Error('offline')
        }
        return { ok: true, mode: 'live', herdingMoves: [{ id: 7, herdName: 'Suffolks', fromField: 'A', toField: 'B', status: 'flying' }] }
      },
    })
    const abort = () => screen.all().findLast(node => Object.keys(node.events).length > 0 && JSON.stringify(node.children).match(/Stop"|Tap again to stop/) !== null)!
    await waitFor(() => Boolean(abort()), 'the move to load')
    screen.press(abort())
    await waitFor(() => screen.texts().includes('Tap again to stop'), 'the confirm step')
    screen.press(abort())
    await waitFor(() => screen.texts().some(text => text.includes('NOT been stopped')), 'the honest message')
    expect(aborts).toBeGreaterThan(0)
    expect(screen.secureStorage).toEqual({ 'openfarm.native.token.v1.a': 't' })
    expect(JSON.stringify(screen.stored)).toContain('/api/herding/7/abort')
  }, 60_000)
})
