import type { accessibleFarmsFor } from '../../app/Support/dashboard'
import { describe, expect, it } from 'bun:test'
import { existsSync, readFileSync } from 'node:fs'
import { CONSOLE_GROUPS, consoleMenu } from '../../app/Support/console-sections'

type Holding = Awaited<ReturnType<typeof accessibleFarmsFor>>[number]
const member = (role: string, fieldIds: number[] | null = null) => ({ id: 1, name: 'Hof', accessVia: 'delegated', role, allowedFieldIds: fieldIds, grants: [{ role, fieldIds }] }) as unknown as Holding
const owner = { ...member('owner'), accessVia: 'owner' } as Holding
const ids = (holding: Holding | null, current = 'overview') => consoleMenu(holding, current).flatMap(group => group.sections.map(section => section.id))
const every = CONSOLE_GROUPS.flatMap(group => group.sections)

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
    expect(ids(owner)).toEqual(every.map(section => section.id))
    expect(ids(null)).toEqual(every.map(section => section.id))
  })

  it('leaves out pages a role cannot open', () => {
    expect(ids(member('night_watch'))).toEqual(['overview', 'notifications', 'weather', 'security', 'portfolio', 'report', 'account'])
    expect(ids(member('contractor', [3]))).toEqual(['overview', 'notifications', 'flights', 'detections', 'weather', 'fields', 'seasons', 'portfolio', 'report', 'account'])
    expect(ids(member('co_manager'))).toEqual(every.map(section => section.id).filter(id => !['planning', 'surveys', 'team'].includes(id)))
    expect(ids(member('nobody'))).toEqual(['overview', 'notifications', 'weather', 'portfolio', 'report', 'account'])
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
