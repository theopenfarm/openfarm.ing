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

/** Press what a screen reader calls by this name. */
function tapLabelled(screen: NativeScreen, label: string): void {
  const node = screen.all().find(item => Object.keys(item.events).length > 0 && (item.props['aria-label'] === label || item.props.accessibilityLabel === label))
  if (!node)
    throw new Error(`nothing is called "${label}": ${screen.texts().join(' | ')}`)
  screen.press(node)
}

const shows = (screen: NativeScreen, text: string) => waitFor(() => screen.texts().some(item => item.includes(text)), `"${text}"`)

describe('native actions', () => {
  it('names what went wrong instead of one message for everything', () => {
    expect(nativeErrorText(new TypeError('fetch failed'), 'Not saved')).toBe('Not saved: no connection. Please try again when you have one.')
    expect(nativeErrorText(new HttpRejectionError(401, ''), 'Not saved')).toBe('Not saved: please sign in first.')
    expect(nativeErrorText(new HttpRejectionError(403, ''), 'Not saved')).toContain('not allowed')
    expect(nativeErrorText(new HttpRejectionError(503, ''), 'Not saved')).toContain('error 503')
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
    expect([disarmsPerimeter(undefined, 'working_day'), disarmsPerimeter('', 'night_armed')]).toEqual([true, false])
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

  const farms = [{ id: 4, name: 'Hill Farm' }, { id: 9, name: 'Valley Farm' }]
  const dashboard = (extra: Record<string, unknown> = {}) => ({ ok: true, mode: 'live', farms: farms.slice(0, 1), ...extra })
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
      return path.includes('/native/dashboard') ? dashboard() : overview('night_armed')
    })
    await shows(screen, 'No open alarms')
    tapLabelled(screen, 'Working day')
    await shows(screen, 'Tap again: Working day')
    expect(modes).toEqual([])
    tapLabelled(screen, 'Working day')
    await waitFor(() => modes.length === 1, 'the mode change')
    expect(modes).toEqual(['working_day'])

    await shows(screen, 'I am done, stop the timer')
    tap(screen, 'I am done, stop the timer')
    await waitFor(() => ended.length === 1, 'the shift to end')
    expect(ended).toEqual(['lw_mine'])
  }, 60_000)

  it('never calls the perimeter clear when it could not load', async () => {
    const screen = mount('Security', () => status(401, { message: 'no' }))
    await shows(screen, 'sign in again')
    expect(screen.texts().join(' ')).not.toContain('No open alarms')
    expect(screen.texts().join(' ')).toContain('we do not know if everything is quiet')
  }, 60_000)

  it('says when the perimeter was last read once it can no longer be, and keeps the incidents', async () => {
    let online = true
    const incident = { id: 3, subject: 'Van at the north gate', severity: 'high', status: 'open', summary: '' }
    const screen = mount('Security', (path) => {
      if (!online)
        throw new Error('offline')
      if (path.includes('/native/dashboard'))
        return dashboard()
      return { data: { ...overview('night_armed').data, incidents: [incident] } }
    })
    await shows(screen, 'Van at the north gate')
    online = false
    tap(screen, 'Refresh')
    await shows(screen, 'We do not know how things are right now. Last checked')
    const text = screen.texts().join(' ')
    expect(text).toContain('Van at the north gate')
    expect(text).not.toContain('No open alarms')
  }, 60_000)

  it('halts nothing until one of several holdings is picked', async () => {
    const halts: unknown[] = []
    const screen = mount('Security', (path, init) => {
      if (path.endsWith('/emergency/halt')) {
        halts.push(JSON.parse(String(init.body)).farm_id)
        return { ok: true, message: 'Halted.' }
      }
      return path.includes('/native/dashboard') ? dashboard({ farms }) : overview('night_armed')
    })
    await shows(screen, 'Choose your farm first')
    tap(screen, 'Stop all drones now')
    await shows(screen, 'Tap again to stop them all')
    tap(screen, 'Tap again to stop them all')
    await shows(screen, 'The drones were NOT stopped')
    expect(halts).toEqual([])
    tap(screen, 'Valley Farm')
    await waitFor(() => JSON.stringify(screen.requests).includes('/api/security?farm_id=9'), 'the other holding to load')
    tap(screen, 'Stop all drones now')
    await shows(screen, 'Tap again to stop them all')
    tap(screen, 'Tap again to stop them all')
    await waitFor(() => halts.length === 1, 'the halt')
    expect(halts).toEqual([9])
  }, 60_000)

  it('shows the notes on a drive and waits for a second tap before it is authorised or started', async () => {
    const sent: [string, any][] = []
    let step = 'planned'
    const screen = mount('Herding', (path, init) => {
      if (path.includes('/native/dashboard'))
        return dashboard({ herdingMoves: [{ id: 7, herdId: 2, herdName: 'Heifers', toFieldId: 5, fromField: 'Hill', toField: 'Dale', status: step }] })
      if (path.includes('/fleet/summary'))
        return { data: { assets: [{ serial: 'OF-1', name: 'Collie', dispatchPermitted: true }, { serial: 'OF-2', name: 'Kelpie', dispatchPermitted: true }, { serial: 'OF-3', name: 'Broken', dispatchPermitted: false }] } }
      if (path.endsWith('/herding/preflight'))
        return { data: { preflight: { ok: true, blockReasons: [], warnings: ['It is warm for cattle.'] } } }
      sent.push([path.split('/').at(-1)!, JSON.parse(String(init.body))])
      step = path.endsWith('/authorise') ? 'authorised' : 'flying'
      return { data: {}, warnings: ['Calves in the mob.'] }
    })
    await shows(screen, 'Yes, go ahead')
    tap(screen, 'Yes, go ahead')
    await shows(screen, 'It is warm for cattle.')
    expect(sent).toEqual([])
    tap(screen, 'Tap again to say yes')
    await shows(screen, 'Your yes is saved. The herd can now be moved. Please note: Calves in the mob.')

    await shows(screen, 'Start the drone')
    tap(screen, 'Start the drone')
    await shows(screen, 'Which drone should fly?')
    expect(screen.texts().join(' ')).not.toContain('Broken')
    tap(screen, 'Tap again to start')
    await shows(screen, 'Choose the drone that should fly.')
    tapLabelled(screen, 'Kelpie, number OF-2')
    tap(screen, 'Tap again to start')
    await shows(screen, 'The drone is on its way.')
    expect(sent).toEqual([['authorise', { farm_id: 4 }], ['start', { aircraft_serial: 'OF-2', farm_id: 4 }]])
  }, 60_000)

  it('signs in with a code, and says a server address cannot be used', async () => {
    const screen = mountNativeScreen(code, 'Settings', {
      platform: 'ios',
      storage: {},
      api: (path, init) => {
        if (path.endsWith('/sign-in'))
          return { requires_two_factor: true, challenge_token: 'c1' }
        if (path.endsWith('/two-factor'))
          return JSON.parse(String(init.body)).code === '123456' ? { ok: true, token: 'signed-in' } : status(401, { message: 'Invalid 2FA verification code.' })
        return dashboard({ farms })
      },
    })
    const type = (label: string, value: string) => screen.type(screen.all().find(node => node.props['aria-label'] === label || node.props.accessibilityLabel === label)!, value)
    await shows(screen, 'This is an example farm')
    type('Email', 'me@example.test')
    type('Password', 'pw')
    tap(screen, 'Use a different server (rarely needed)')
    await shows(screen, 'Server address')
    type('Server address', 'my farm')
    tap(screen, 'Sign in')
    await shows(screen, 'not a server address')
    expect(screen.requests).toEqual([])

    type('Server address', 'https://openfarm.ing')
    tap(screen, 'Sign in')
    await shows(screen, 'authenticator app for me@example.test')
    await shows(screen, 'Sign in with this code')
    type('Code from your authenticator app', '000000')
    tap(screen, 'Sign in with this code')
    await shows(screen, 'Invalid 2FA')
    type('Code from your authenticator app', '123456')
    tap(screen, 'Sign in with this code')
    await shows(screen, 'Valley Farm')
    expect(screen.texts().join(' ')).not.toContain('example farm')
    tap(screen, 'Valley Farm')
    expect(JSON.stringify(screen.stored)).toContain('\\"farmId\\":9')
  }, 60_000)

  it('labels sample data on every screen, and only for someone who is not signed in', async () => {
    for (const name of ['Briefing', 'Detections', 'Fields', 'Fleet', 'Herding', 'Home', 'Security', 'Settings']) {
      const api: NativeScreenOptions['api'] = path => path.includes('/native/dashboard') ? { ok: true, mode: 'demo' } : status(401, {})
      const sample = mountNativeScreen(code, name, { platform: 'ios', storage: {}, api })
      await shows(sample, 'This is an example farm, not your own.')
      const live = mount(name, path => path.includes('/native/dashboard') ? dashboard() : overview('working_day'))
      await waitFor(() => live.texts().length > 0, name)
      expect(live.texts().join(' ')).not.toContain('example farm')
    }
  }, 60_000)

  it('drops the rows of the old holding as soon as another one is opened', async () => {
    let release: (() => void) | undefined
    const screen = mount('Fields', async (path) => {
      if (!path.includes('farm_id=9'))
        return dashboard({ farms, fields: [{ id: 1, name: 'Hill top', crop: 'Wheat', hectares: 4 }] })
      await new Promise<void>((resolve) => {
        release = resolve
      })
      return dashboard({ farms, fields: [{ id: 2, name: 'Valley floor', crop: 'Maize', hectares: 6 }] })
    })
    await shows(screen, 'Hill top')
    const key = Object.keys(PROFILE)[0]!
    const stored = JSON.parse(String(screen.stored[key]))
    screen.stored[key] = JSON.stringify({ ...stored, profiles: stored.profiles.map((item: any) => ({ ...item, farmId: 9 })) })
    screen.appear()
    await waitFor(() => !screen.texts().some(text => text.includes('Hill top')), 'the old rows to go')
    // The rows go before the request is made; answering earlier answers nobody.
    await waitFor(() => release !== undefined, 'the other holding to be asked for')
    release!()
    await shows(screen, 'Valley floor')
  }, 60_000)

  it('briefs on the field that was picked, by its name, with the weather that was typed', async () => {
    const asked: any[] = []
    const screen = mount('Briefing', (path, init) => {
      if (path.includes('/native/dashboard'))
        return dashboard({ fields: [{ id: 5, name: 'Dale', crop: 'Wheat', hectares: 4 }] })
      asked.push(JSON.parse(String(init.body)))
      return { data: { farmName: 'A', overallStatus: 'safety_blocks_active', summary: 'Blocked', items: [{ category: 'legal_lockout', severity: 'block', headline: 'Field 5 has an active statutory spray lockout', recommendation: '', citation: '' }] } }
    })
    await shows(screen, 'Dale')
    tap(screen, 'Dale')
    await shows(screen, 'Dale has an active statutory spray lockout')
    tap(screen, 'Enter the weather yourself')
    await shows(screen, 'Check with this weather')
    screen.type(screen.all().find(node => node.props.placeholder === 'Temperature (°C)')!, '18,5')
    tapLabelled(screen, 'There is no inversion')
    tap(screen, 'Check with this weather')
    await waitFor(() => asked.length === 3, 'the briefing with weather')
    expect(asked).toEqual([{ farm_id: 4 }, { farm_id: 4, fieldId: 5 }, { farm_id: 4, fieldId: 5, ambientTempC: 18.5, inversionPresent: false }])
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
    await shows(detections, 'We are not sure about this one.')
    await shows(detections, 'Walk there')
    online = false
    tap(detections, 'Done')
    await waitFor(() => JSON.stringify(detections.stored).includes('/api/native/detections/9'), 'the decision to be kept')

    online = true
    const fields = mount('Fields', api)
    await shows(fields, 'Cancel this flight')
    online = false
    tap(fields, 'Cancel this flight')
    await shows(fields, 'Yes, cancel it')
    expect(JSON.stringify(fields.stored)).not.toContain('/cancel')
    tap(fields, 'Yes, cancel it')
    await shows(fields, 'is still booked')
    expect(JSON.stringify(fields.stored)).toContain('/api/native/flights/4/cancel')
  }, 60_000)

  it('creates a responder pass only for a named gate and a second tap, and can end it', async () => {
    const calls: string[] = []
    const screen = mount('FirePass', (path, init) => {
      if (path.includes('/emergency-pass')) {
        calls.push(path.endsWith('/revoke') ? 'end' : JSON.parse(String(init.body)).gate_label)
        return { ok: true, data: { id: 'p1', url: 'https://openfarm.ing/emergency/x' } }
      }
      return path.includes('/native/dashboard') ? dashboard() : { data: { farmName: 'A', overallStatus: 'all_clear', summary: 'Ready', items: [] } }
    })
    await shows(screen, 'Create the pass')
    tap(screen, 'Create the pass')
    await shows(screen, 'First say which gate')
    expect(calls).toEqual([])
    const input = screen.all().find(node => node.props['aria-label'] === 'Which gate should they use?')!
    screen.type(input, 'North gate')
    tap(screen, 'Create the pass')
    await shows(screen, 'Tap again to create it')
    expect(calls).toEqual([])
    tap(screen, 'Tap again to create it')
    await shows(screen, 'End the pass')
    tap(screen, 'End the pass')
    await shows(screen, 'Tap again to end it')
    tap(screen, 'Tap again to end it')
    await shows(screen, 'The pass has ended')
    expect(calls).toEqual(['North gate', 'end'])
  }, 60_000)
})

describe('desktop screens', () => {
  let code = ''
  beforeAll(async () => {
    code = await bundle('desktop', 'Main')
  }, 60_000)

  const farms = [{ id: 4, name: 'Hill Farm' }, { id: 9, name: 'Valley Farm' }]
  const press = (screen: NativeScreen, testID: string) => {
    const node = screen.all().find(item => item.props.testID === testID)
    if (!node)
      throw new Error(`no ${testID}: ${screen.texts().join(' | ')}`)
    screen.press(node)
  }
  const mount = (name: string, api: NativeScreenOptions['api'], storage: Record<string, unknown> = PROFILE) =>
    mountNativeScreen(code, name, { platform: 'macos', storage, api })

  it('asks for a first field on an empty farm, and never says all is well when it could not load', async () => {
    const screen = mount('Main', () => ({ ok: true, mode: 'live', farms: farms.slice(0, 1), farm: { ...farms[0], role: 'owner' } }))
    await shows(screen, 'Add your first field')
    expect(screen.texts().join(' ')).not.toContain('All good')
    expect(screen.texts().join(' ')).not.toContain('example farm')
    await shows(mount('Main', () => ({ ok: true, mode: 'demo' }), {}), 'This is an example farm')
    const failed = mount('Main', () => status(503, {}))
    await shows(failed, 'We could not load everything just now')
    expect(failed.texts().join(' ')).not.toContain('All good')
  }, 60_000)

  it('opens another holding of the account, and halts only that one', async () => {
    const halts: unknown[] = []
    const screen = mount('Main', (path, init) => {
      if (path.endsWith('/emergency/halt')) {
        halts.push(JSON.parse(String(init.body)).farm_id)
        return { ok: true, message: 'Halted.' }
      }
      const second = path.includes('farm_id=9')
      return { ok: true, mode: 'live', farms, farm: second ? farms[1] : farms[0], detections: [{ id: 1, label: second ? 'Dock' : 'Thistle', kind: 'weed', field: 'Hill', severity: 'high', status: 'open' }] }
    })
    press(screen, 'nav-detections')
    await shows(screen, 'Thistle')
    await shows(screen, 'no drone can be stopped from here')
    press(screen, 'workspace-switcher')
    await shows(screen, 'Valley Farm')
    press(screen, 'holding-9')
    await shows(screen, 'Dock')
    expect(screen.texts().join(' ')).not.toContain('Thistle')
    expect(screen.texts().join(' ')).not.toContain('no drone can be stopped')
    press(screen, 'nav-security')
    await shows(screen, 'Stop all drones now')
    press(screen, 'btn-emergency-halt')
    await shows(screen, 'Click again to stop them all')
    press(screen, 'btn-emergency-halt')
    await waitFor(() => halts.length === 1, 'the halt')
    expect(halts).toEqual([9])
  }, 60_000)

  it('names the aircraft when a drive starts, after a second click', async () => {
    const sent: any[] = []
    const screen = mount('Main', (path, init) => {
      if (path.includes('/fleet/summary'))
        return { data: { assets: [{ serial: 'OF-1', name: 'Collie', dispatchPermitted: true }] } }
      if (path.endsWith('/herding/preflight'))
        return { data: { preflight: { ok: false, blockReasons: ['Too dark to see the mob.'], warnings: [] } } }
      if (path.endsWith('/start')) {
        sent.push(JSON.parse(String(init.body)))
        return { data: {} }
      }
      return { ok: true, mode: 'live', farms: farms.slice(0, 1), herdingMoves: [{ id: 7, herdId: 2, herdName: 'Heifers', toFieldId: 5, status: 'authorised' }] }
    })
    press(screen, 'nav-more')
    await shows(screen, 'Moving animals')
    press(screen, 'nav-herding')
    await shows(screen, 'Start the drone')
    press(screen, 'btn-herding-start-7')
    await shows(screen, 'Too dark to see the mob.')
    expect(sent).toEqual([])
    press(screen, 'btn-herding-start-7')
    await shows(screen, 'The drone is on its way.')
    expect(sent).toEqual([{ aircraft_serial: 'OF-1', farm_id: 4 }])
  }, 60_000)

  it('asks for the second factor in Settings, and lets a holding be picked', async () => {
    const settings = await bundle('desktop', 'Settings')
    const screen = mountNativeScreen(settings, 'Settings', { platform: 'macos', storage: {}, api: (path, init) => {
      if (path.endsWith('/auth/sign-in'))
        return { requires_two_factor: true, challenge_token: 'c1' }
      if (path.endsWith('/auth/two-factor'))
        return JSON.parse(String(init.body)).code === '123456' ? { token: 't', refresh_token: 'r', user: { email: 'a@example.test' } } : status(422, { message: 'That code is not right.' })
      return { ok: true, mode: 'live', farms, farm: farms[0] }
    } })
    const fill = (label: string, text: string) => screen.type(screen.all().find(item => item.props['aria-label'] === label)!, text)
    fill('Email', 'a@example.test')
    fill('Password', 'secret-pass')
    press(screen, 'login-submit')
    await shows(screen, 'Sign in with this code')
    fill('Code from your authenticator app', '000000')
    press(screen, 'login-submit')
    await shows(screen, 'That code is not right.')
    fill('Code from your authenticator app', '123456')
    press(screen, 'login-submit')
    await waitFor(() => screen.all().some(item => item.props.testID === 'settings-holding-9'), 'the holdings')
    press(screen, 'settings-holding-9')
    await shows(screen, 'The app now shows this farm.')
    expect(String(screen.stored['openfarm.native.profiles.v1'])).toContain('"farmId":9')
  }, 60_000)

  it('still has a way to end a pass', () => expect(code).toContain('btn-end-pass'))
})
