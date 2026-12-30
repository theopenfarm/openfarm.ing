import type { accessibleFarmsFor } from '../../app/Support/dashboard'
import { describe, expect, it } from 'bun:test'
import { existsSync, readFileSync } from 'node:fs'
import { CONSOLE_GROUPS, consoleMenu, everydayMenu, partitionConsoleMenu, PHONE_ITEMS } from '../../app/Support/console-sections'
import { EMPTY_HOLDING_MODULES } from '../../app/Support/holding-config'

type Holding = Awaited<ReturnType<typeof accessibleFarmsFor>>[number]
const member = (role: string, fieldIds: number[] | null = null) => ({ id: 1, name: 'Hof', accessVia: 'delegated', role, allowedFieldIds: fieldIds, grants: [{ role, fieldIds }] }) as unknown as Holding
const owner = { ...member('owner'), accessVia: 'owner' } as Holding
const ids = (holding: Holding | null, current = 'overview') => consoleMenu(holding, current).flatMap(group => group.sections.map(section => section.id))
const every = CONSOLE_GROUPS.flatMap(group => group.sections)
const farmers = every.filter(section => !section.staffOnly)

describe('the console menu', () => {
  it('lists every console page once, each with a page behind it and a name in the menu', () => {
    expect(new Set(every.map(section => section.id)).size).toBe(every.length)
    const menus = ['en', 'de', 'nl'].map(locale => JSON.parse(readFileSync(`resources/translations/${locale}.json`, 'utf8')).menu)
    for (const section of every) {
      const path = `resources/views${section.href}`
      expect(existsSync(`${path}.stx`) || existsSync(`${path}/index.stx`), section.href).toBe(true)
      for (const menu of menus) {
        expect(menu[section.id], section.id).toBeTruthy()
        expect(menu.about[section.id], section.id).toBeTruthy()
      }
    }
  })

  it('shows an owner, and somebody without a holding yet, everything', () => {
    expect(ids(owner)).toEqual(farmers.map(section => section.id))
    expect(ids(null)).toEqual(farmers.map(section => section.id))
  })

  it('leaves out pages a role cannot open', () => {
    expect(ids(member('night_watch'))).toEqual(['overview', 'notifications', 'security', 'portfolio', 'report', 'account'])
    expect(ids(member('contractor', [3]))).toEqual(['overview', 'notifications', 'flights', 'detections', 'weather', 'fields', 'seasons', 'capabilities', 'portfolio', 'report', 'account'])
    expect(ids(member('co_manager'))).toEqual(farmers.map(section => section.id).filter(id => !['planning', 'surveys', 'team'].includes(id)))
    expect(ids(member('nobody'))).toEqual(['overview', 'notifications', 'portfolio', 'report', 'account'])
  })

  it('lists the staff pages for staff alone, whatever the role on the holding', () => {
    const staffPages = every.filter(section => section.staffOnly).map(section => section.id)
    expect(staffPages).toEqual(['admin', 'requests', 'community', 'directory', 'people', 'staff'])
    for (const holding of [owner, member('co_manager'), null]) {
      expect(ids(holding)).not.toContain('community')
      expect(ids(holding, 'community')).not.toContain('community')
      expect(consoleMenu(holding, 'overview', true).flatMap(group => group.sections.map(section => section.id))).toContain('community')
    }
  })

  it('shows staff their own pages first, and a farm\'s pages only once they chose one', () => {
    const looking = { ...member('staff'), accessVia: 'staff' } as Holding
    const menu = (holding: Holding | null, chosen: boolean) => consoleMenu(holding, 'admin', true, chosen).flatMap(group => group.sections.map(section => section.id))
    expect(menu(looking, false)).toEqual(['admin', 'requests', 'community', 'directory', 'people', 'staff', 'notifications', 'portfolio', 'report', 'account'])
    expect(menu(null, false)).not.toContain('fields')
    expect(menu(looking, true)).toContain('overview')
    expect(menu(owner, false), 'a farmer who is staff too keeps their farm').toContain('fields')
  })

  it('keeps the page somebody is on, so the menu always says where they are', () => {
    expect(ids(member('night_watch'), 'herding')).toContain('herding')
  })

  it('keeps its hidden phone headings inside the strip, so they never widen the page', () => {
    const phone = readFileSync('public/console.css', 'utf8').split('@media (max-width: 1023px)')[1]!.split('\n@media')[0]!
    expect(phone).toMatch(/\.rail-heading \{ position: absolute/)
    expect(phone.match(/\.console-rail \{[^}]*\}/)![0]).toContain('position: fixed;')
  })
})

describe('the short menu beside every page', () => {
  const listed = (menu: ReturnType<typeof everydayMenu>) => menu.everyday.map(section => section.id)

  it('names only the everyday pages, the most used first, and leaves the rest to More', () => {
    const menu = everydayMenu(owner, 'overview')
    expect(listed(menu)).toEqual(['overview', 'detections', 'fields', 'weather', 'flights', 'notifications'])
    expect(listed(menu).slice(0, PHONE_ITEMS)).toEqual(['overview', 'detections', 'fields', 'weather'])
    expect(menu.more).toBe(true)
    expect(menu.here).toBeNull()
  })

  it('shows herds and trees only to a farm that has them, or on their own page', () => {
    expect(listed(everydayMenu(owner, 'overview', { used: new Set(['herding']) }))).toContain('herding')
    expect(listed(everydayMenu(owner, 'overview', { used: new Set(['herding']) }))).not.toContain('trees')
    expect(listed(everydayMenu(owner, 'trees'))).toContain('trees')
  })

  it('says where somebody is on a page the menu does not name', () => {
    expect(everydayMenu(owner, 'fleet').here?.id).toBe('fleet')
  })

  it('lists every page of a role that has only a few, so nothing hides behind More', () => {
    const menu = everydayMenu(member('night_watch'), 'overview')
    expect(listed(menu)).toEqual(ids(member('night_watch')))
    expect(menu.more).toBe(false)
  })

  it('shows somebody without a farm only what works without one', () => {
    const menu = everydayMenu(null, 'overview')
    expect(listed(menu)).toEqual(['overview', 'notifications', 'account'])
    expect(menu.more).toBe(false)
  })

  it('keeps the staff pages under their own heading', () => {
    const menu = everydayMenu(owner, 'admin', { staff: true })
    expect(menu.staff.map(section => section.id)).toEqual(['admin', 'requests', 'community', 'directory', 'people', 'staff'])
    expect(listed(menu)).toContain('fields')
    expect(listed(menu)).not.toContain('admin')
  })

  it('partitions the sidebar to show only configured modules for a holding and tucks the rest into more tools', () => {
    const permitted = consoleMenu(owner, 'overview')
    const fresh = partitionConsoleMenu(permitted, { ...EMPTY_HOLDING_MODULES, hasHolding: true }, 'overview')
    expect(fresh.primaryGroups.flatMap(g => g.sections.map(s => s.id))).toEqual(['overview', 'notifications', 'fields', 'account'])
    expect(fresh.moreSections.map(s => s.id)).toContain('herding')
    expect(fresh.moreSections.map(s => s.id)).toContain('trees')
    expect(fresh.moreSections.map(s => s.id)).toContain('security')

    const arable = partitionConsoleMenu(permitted, {
      ...EMPTY_HOLDING_MODULES,
      hasHolding: true,
      hasFields: true,
      hasFlights: true,
      hasDetections: true,
      hasDrone: true,
      hasCapabilities: true,
      hasFleet: true,
      hasSustainability: true,
    }, 'overview')
    const arableIds = arable.primaryGroups.flatMap(g => g.sections.map(s => s.id))
    expect(arableIds).toEqual(['overview', 'notifications', 'flights', 'detections', 'weather', 'fields', 'sustainability', 'drone', 'capabilities', 'fleet', 'account'])
    expect(arable.moreSections.map(s => s.id)).not.toContain('flights')
    expect(arable.moreSections.map(s => s.id)).toContain('trees')
    expect(arable.moreSections.map(s => s.id)).toContain('herding')

    const visitingUnconfigured = partitionConsoleMenu(consoleMenu(owner, 'trees'), { ...EMPTY_HOLDING_MODULES, hasHolding: true }, 'trees')
    expect(visitingUnconfigured.primaryGroups.flatMap(g => g.sections.map(s => s.id))).toContain('trees')

    const noHolding = partitionConsoleMenu(consoleMenu(null, 'overview'), EMPTY_HOLDING_MODULES, 'overview')
    expect(noHolding.primaryGroups.flatMap(g => g.sections.map(s => s.id))).toEqual(['overview', 'notifications', 'report', 'account'])
  })
})
