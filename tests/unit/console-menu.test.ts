import type { accessibleFarmsFor } from '../../app/Support/dashboard'
import { describe, expect, it } from 'bun:test'
import { existsSync, readFileSync } from 'node:fs'
import { CONSOLE_GROUPS, consoleMenu } from '../../app/Support/console-sections'

type Holding = Awaited<ReturnType<typeof accessibleFarmsFor>>[number]
const member = (role: string, fieldIds: number[] | null = null) => ({ id: 1, name: 'Hof', accessVia: 'delegated', role, allowedFieldIds: fieldIds, grants: [{ role, fieldIds }] }) as unknown as Holding
const owner = { ...member('owner'), accessVia: 'owner' } as Holding
const ids = (holding: Holding | null, current = 'overview') => consoleMenu(holding, current).flatMap(group => group.sections.map(section => section.id))
const every = CONSOLE_GROUPS.flatMap(group => group.sections)
const farmers = every.filter(section => !section.staffOnly)

describe('the console menu', () => {
  it('lists every console page once, each with a page behind it and a name in the menu', () => {
    expect(new Set(every.map(section => section.id)).size).toBe(every.length)
    const menu = readFileSync('resources/partials/dashboard-rail.stx', 'utf8')
    for (const section of every) {
      const path = `resources/views${section.href}`
      expect(existsSync(`${path}.stx`) || existsSync(`${path}/index.stx`), section.href).toBe(true)
      expect(menu, section.id).toMatch(new RegExp(`\\n  ${section.id}: '\\{t:`))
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
    expect(phone.match(/\.console-rail \{[^}]*\}/)![0]).toContain('position: relative;')
  })
})
