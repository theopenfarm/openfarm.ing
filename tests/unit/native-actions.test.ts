import type { NativeNode, NativeScreen, NativeScreenOptions } from '@stacksjs/stx/native/testing'
import { beforeAll, describe, expect, it } from 'bun:test'
import { join, resolve } from 'node:path'
import { compileNativeBundle } from '@stacksjs/stx/native'
import { mountNativeScreen, status, waitFor } from '@stacksjs/stx/native/testing'
import { walkingDirectionsUrl } from '../../app/Support/walking-directions'
import desktopConfig from '../../config/desktop'
import mobileConfig from '../../config/mobile'
import { disarmsPerimeter, nativeErrorText, secondTap } from '../../resources/native/native-actions'
import { HttpRejectionError } from '../../resources/native/openfarm-client'

const root = resolve(import.meta.dir, '../..')
const PROFILE = { 'openfarm.native.profiles.v1': JSON.stringify({ activeId: 'a', profiles: [{ id: 'a', name: 'A', url: 'https://openfarm.ing', token: 't', source: 'saved' }] }) }

async function bundle(dir: string, initialScreen: string): Promise<string> {
  const files = [...new Bun.Glob('*.stx').scanSync(join(root, 'resources/native', dir))]
  const screens = Object.fromEntries(files.map(file => [file.replace('.stx', ''), join(root, 'resources/native', dir, file)]))
  return (await compileNativeBundle({ screens, initialScreen, minify: false, root })).code
}

const words = (node: NativeNode | string): string => typeof node === 'string' ? node : [node.props.text ?? '', ...node.children.map(words)].join(' ')

/** Press the innermost pressable node showing exactly this text. */
function tap(screen: NativeScreen, text: string): void {
  const node = screen.all().findLast(item => Object.keys(item.events).length > 0 && words(item).trim().replace(/\s+/g, ' ') === text)
  if (!node)
    throw new Error(`nothing to press says "${text}": ${screen.texts().join(' | ')}`)
  screen.press(node)
}

const shows = (screen: NativeScreen, text: string) => waitFor(() => screen.texts().some(item => item.includes(text)), `"${text}"`)

describe('native actions', () => {
  it('names what went wrong instead of one message for everything', () => {
    expect(nativeErrorText(new TypeError('fetch failed'), 'Not saved')).toBe('Not saved: no connection to the server.')
    expect(nativeErrorText(new HttpRejectionError(401, ''), 'Not saved')).toContain('Sign in again')
    expect(nativeErrorText(new HttpRejectionError(403, ''), 'Not saved')).toContain('role')
    expect(nativeErrorText(new HttpRejectionError(503, ''), 'Not saved')).toContain('HTTP 503')
    expect(nativeErrorText(new HttpRejectionError(409, 'already flown'), 'Not saved')).toBe('Not saved: already flown')
  })

  it('links walking directions only to a real position, latitude first', () => {
    expect(walkingDirectionsUrl([10.07, 52.61])).toContain('destination=52.61,10.07&travelmode=walking')
    expect([walkingDirectionsUrl(null), walkingDirectionsUrl(undefined), walkingDirectionsUrl([0, 0]), walkingDirectionsUrl([Number.NaN, 52])]).toEqual(['', '', '', ''])
  })

  it('confirms only a second tap on the same thing, within the window', async () => {
    const seen: string[] = []
    const guard = secondTap(key => seen.push(key), 20)
    expect(guard.confirmed('a')).toBe(false)
    expect(guard.confirmed('b')).toBe(false)
    expect(guard.confirmed('b')).toBe(true)
    expect(guard.confirmed('a')).toBe(false)
    await waitFor(() => seen.at(-1) === '', 'the window to close')
    expect(guard.confirmed('a')).toBe(false)
    guard.clear()
  })

  it('asks before the perimeter stops being watched, not before it starts', () => {
    expect(disarmsPerimeter('night_armed', 'working_day')).toBe(true)
    expect(disarmsPerimeter('away_holiday', 'lambing_calving')).toBe(true)
    expect(disarmsPerimeter('night_armed', 'away_holiday')).toBe(false)
    expect(disarmsPerimeter('working_day', 'night_armed')).toBe(false)
  })

  it('declares what the apps send to Apple, with no tracking', () => {
    for (const privacy of [mobileConfig.ios!.privacy!, desktopConfig.macos!.privacy!]) {
      expect(privacy.tracking).toBe(false)
      expect(privacy.collectedDataTypes!.map(item => item.type)).toContain('NSPrivacyCollectedDataTypeEmailAddress')
      expect(privacy.collectedDataTypes!.every(item => item.linked && !item.tracking && item.purposes.length > 0)).toBe(true)
    }
  })
})

describe('mobile screens', () => {
  let code = ''
  beforeAll(async () => {
    code = await bundle('mobile', 'Detections')
  }, 60_000)

  const mount = (screen: string, api: NativeScreenOptions['api'], storage: Record<string, unknown> = {}) =>
    mountNativeScreen(code, screen, { platform: 'ios', capabilities: ['dialog'], storage: { ...PROFILE, ...storage }, api })

  const overview = (mode: string) => ({ data: { mode, metrics: { sensorsOnline: 2, sensorsTotal: 2, openIncidents: 0, legalHolds: 0 }, incidents: [] } })

  it('takes two taps to disarm the perimeter, and finds a shift started on another device', async () => {
    const modes: string[] = []
    const ended: string[] = []
    const screen = mount('Security', (path, init) => {
      if (path.endsWith('/api/security/mode')) {
        modes.push(JSON.parse(String(init.body)).mode)
        return { ok: true }
      }
      if (path.endsWith('/lone-worker')) {
        const body = JSON.parse(String(init.body))
        if (body.operation === 'close')
          ended.push(body.sessionId)
        return { ok: true, data: { worker: 'me@example.test', sessions: [{ id: 'lw_other', workerId: 'you@example.test', status: 'active' }, { id: 'lw_mine', workerId: 'Me@example.test', status: 'active' }] } }
      }
      return overview('night_armed')
    })
    await shows(screen, 'Perimeter clear')
    tap(screen, 'Working Day')
    await shows(screen, 'Confirm Working Day')
    expect(modes).toEqual([])
    tap(screen, 'Confirm Working Day')
    await waitFor(() => modes.length === 1, 'the mode change')
    expect(modes).toEqual(['working_day'])

    await shows(screen, 'End shift')
    tap(screen, 'End shift')
    await waitFor(() => ended.length === 1, 'the shift to end')
    expect(ended).toEqual(['lw_mine'])
  }, 60_000)

  it('never calls the perimeter clear when it could not load', async () => {
    const screen = mount('Security', () => status(401, { message: 'no' }))
    await shows(screen, 'Sign in again')
    expect(screen.texts().join(' ')).not.toContain('Perimeter clear')
    expect(screen.texts().join(' ')).toContain('does not say whether the perimeter is clear')
  }, 60_000)

  it('keeps a decision made offline and does not call an unsent cancellation cancelled', async () => {
    let online = true
    const api: NativeScreenOptions['api'] = (_path, init) => {
      if (init.method === 'POST' && !online)
        throw new Error('offline')
      return {
        ok: true,
        mode: 'live',
        detections: [{ id: 9, kind: 'weed', label: 'Thistle', severity: 'high', status: 'open', needsReview: true, field: 'Hill', foundOn: '', coordinates: [10.07, 52.61] }],
        fields: [],
        flights: [{ id: 4, field: 'Hill', purpose: 'field-mapping', status: 'scheduled', hectares: 4 }],
      }
    }
    const detections = mount('Detections', api)
    await shows(detections, 'Thistle')
    detections.press(detections.all().findLast(node => Object.keys(node.events).length > 0 && words(node).includes('Thistle'))!)
    await shows(detections, 'The model was unsure')
    await shows(detections, 'Walk There')
    online = false
    tap(detections, 'Mark Treated')
    await waitFor(() => JSON.stringify(detections.stored).includes('/api/native/detections/9'), 'the decision to be kept')

    online = true
    const fields = mount('Fields', api)
    await shows(fields, 'Cancel')
    online = false
    tap(fields, 'Cancel')
    await shows(fields, 'Confirm cancel')
    expect(JSON.stringify(fields.stored)).not.toContain('/cancel')
    tap(fields, 'Confirm cancel')
    await shows(fields, 'is still booked')
    expect(JSON.stringify(fields.stored)).toContain('/api/native/flights/4/cancel')
  }, 60_000)

  it('creates a responder pass only for a named gate and a second tap, and can end it', async () => {
    const calls: string[] = []
    const screen = mount('Briefing', (path, init) => {
      if (path.includes('/emergency-pass')) {
        calls.push(path.endsWith('/revoke') ? 'end' : JSON.parse(String(init.body)).gate_label)
        return { ok: true, data: { id: 'p1', url: 'https://openfarm.ing/emergency/x' } }
      }
      return { data: { farmName: 'A', overallStatus: 'all_clear', summary: 'Ready', items: [] } }
    })
    await shows(screen, 'Ready')
    tap(screen, 'Feuerwehr')
    await shows(screen, 'Create 4-hour pass')
    tap(screen, 'Create 4-hour pass')
    await shows(screen, 'Say which gate')
    expect(calls).toEqual([])
    const input = screen.all().find(node => node.props.placeholder === 'Which gate they should use')!
    screen.type(input, 'North gate')
    tap(screen, 'Create 4-hour pass')
    await shows(screen, 'Confirm: create pass')
    expect(calls).toEqual([])
    tap(screen, 'Confirm: create pass')
    await shows(screen, 'End pass')
    tap(screen, 'End pass')
    await shows(screen, 'Confirm end')
    tap(screen, 'Confirm end')
    await shows(screen, 'The pass has ended')
    expect(calls).toEqual(['North gate', 'end'])
  }, 60_000)
})

it('the desktop app compiles', async () => {
  expect(await bundle('desktop', 'Main')).toContain('btn-end-pass')
}, 60_000)
