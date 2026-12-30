import type { accessibleFarmsFor } from './dashboard'
import { scopedFieldIds } from './dashboard'

type Holding = Awaited<ReturnType<typeof accessibleFarmsFor>>[number]

export interface ConsoleSection {
  /** The page's own name in the address: `/dashboard/<id>`. */
  id: string
  href: string
  icon: string
  /** What a team role needs for the page to show it anything. Left out, everybody may open it. */
  needs?: string
  /** Whether a grant for some fields only is enough. */
  perField?: true
  /** Shows only what the signed-in person owns, whatever a grant says. */
  ownerOnly?: true
  /** For Open Farming's own staff. */
  staffOnly?: true
  /** The address without the holding, for a page about all of them. */
  everyHolding?: true
}

/** Every page of the console, by what a farmer goes there for. The page behind "More" lists them all. */
export const CONSOLE_GROUPS: readonly { id: 'admin' | 'today' | 'land' | 'equipment' | 'holding', sections: readonly ConsoleSection[] }[] = [
  {
    id: 'admin',
    sections: [
      { id: 'admin', href: '/dashboard/admin', icon: 'i-hugeicons-home-01', staffOnly: true, everyHolding: true },
      { id: 'requests', href: '/dashboard/requests', icon: 'i-hugeicons-mail-01', staffOnly: true, everyHolding: true },
      { id: 'community', href: '/dashboard/community', icon: 'i-hugeicons-checkmark-badge-01', staffOnly: true, everyHolding: true },
      { id: 'directory', href: '/dashboard/directory', icon: 'i-hugeicons-store-01', staffOnly: true, everyHolding: true },
      { id: 'people', href: '/dashboard/people', icon: 'i-hugeicons-user-multiple', staffOnly: true, everyHolding: true },
      { id: 'staff', href: '/dashboard/staff', icon: 'i-hugeicons-user-shield-01', staffOnly: true, everyHolding: true },
    ],
  },
  {
    id: 'today',
    sections: [
      { id: 'overview', href: '/dashboard', icon: 'i-hugeicons-dashboard-square-01' },
      { id: 'notifications', href: '/dashboard/notifications', icon: 'i-hugeicons-notification-03', everyHolding: true },
      { id: 'flights', href: '/dashboard/flights', icon: 'i-hugeicons-calendar-03', needs: 'flights:read', perField: true },
      { id: 'detections', href: '/dashboard/detections', icon: 'i-hugeicons-search-area', needs: 'detections:read', perField: true },
      { id: 'weather', href: '/dashboard/weather', icon: 'i-hugeicons-sun-cloud-02', needs: 'fields:read', perField: true },
      { id: 'herding', href: '/dashboard/herding', icon: 'i-hugeicons-route-01', needs: 'herding:read' },
      { id: 'security', href: '/dashboard/security', icon: 'i-hugeicons-shield-01', needs: 'security:read' },
    ],
  },
  {
    id: 'land',
    sections: [
      { id: 'fields', href: '/dashboard/fields', icon: 'i-hugeicons-location-01', needs: 'fields:read', perField: true },
      { id: 'seasons', href: '/dashboard/seasons', icon: 'i-hugeicons-plant-04', needs: 'fields:read', perField: true },
      { id: 'trees', href: '/dashboard/trees', icon: 'i-hugeicons-tree-01', needs: 'fields:read' },
      { id: 'sustainability', href: '/dashboard/sustainability', icon: 'i-hugeicons-leaf-01', needs: 'sustainability:read' },
      { id: 'planning', href: '/dashboard/planning', icon: 'i-hugeicons-maps-square-01', ownerOnly: true },
      { id: 'surveys', href: '/dashboard/surveys', icon: 'i-hugeicons-folder-open', ownerOnly: true },
    ],
  },
  {
    id: 'equipment',
    sections: [
      { id: 'drone', href: '/dashboard/drone', icon: 'i-hugeicons-drone', needs: 'fleet:read' },
      { id: 'capabilities', href: '/dashboard/capabilities', icon: 'i-hugeicons-checkmark-square-02', needs: 'flights:read', perField: true },
      { id: 'fleet', href: '/dashboard/fleet', icon: 'i-hugeicons-wrench-01', needs: 'fleet:read' },
    ],
  },
  {
    id: 'holding',
    sections: [
      { id: 'profile', href: '/dashboard/profile', icon: 'i-hugeicons-store-01', needs: 'profile:write' },
      { id: 'team', href: '/dashboard/team', icon: 'i-hugeicons-user-group', needs: 'team:manage' },
      { id: 'integrations', href: '/dashboard/integrations', icon: 'i-hugeicons-webhook', needs: 'webhooks:manage' },
      { id: 'portfolio', href: '/dashboard/portfolio', icon: 'i-hugeicons-building-03', everyHolding: true },
      { id: 'report', href: '/field-report', icon: 'i-hugeicons-document-validation', everyHolding: true },
      { id: 'account', href: '/account', icon: 'i-hugeicons-user' },
    ],
  },
]

/**
 * The menu for one holding: only pages that show this person something. A page
 * they are on stays, so the menu always says where they are. Without a holding
 * every page is listed, because the first one makes them an owner. Staff pages
 * are listed for `staff` alone, first. Staff with no holding of their own see
 * the pages of a farm only once they have `chosen` one to look at.
 */
export function consoleMenu(holding: Holding | null, current: string, staff = false, chosen = false) {
  const visiting = staff && !chosen && (!holding || holding.accessVia === 'staff')
  const opens = (section: ConsoleSection): boolean => {
    if (section.staffOnly)
      return staff
    if (visiting)
      return section.everyHolding === true || section.id === current || section.id === 'account'
    if (!holding || section.id === current)
      return true
    if (section.ownerOnly)
      return holding.accessVia === 'owner'
    if (!section.needs)
      return true
    const fields = scopedFieldIds(holding, section.needs)
    return fields === null || (section.perField === true && fields.length > 0)
  }
  return CONSOLE_GROUPS
    .map(group => ({ id: group.id, sections: group.sections.filter(opens) }))
    .filter(group => group.sections.length > 0)
}

/**
 * What the menu shows without asking, in this order. A phone has room for the
 * first four, so those are what a farmer opens most out on the field.
 */
const EVERYDAY = ['overview', 'detections', 'fields', 'weather', 'flights', 'herding', 'trees', 'notifications']

/** Everyday pages only for those who have the thing they are about. */
const ONLY_WHEN_USED = new Set(['herding', 'trees'])

/** Items a phone shows next to "More". */
export const PHONE_ITEMS = 4

export interface EverydayMenu {
  /** Staff's own pages, first and under their own heading. */
  staff: ConsoleSection[]
  everyday: ConsoleSection[]
  /** The page somebody is on when it is none of the above, shown under "More". */
  here: ConsoleSection | null
  /** Whether there are pages the menu leaves to "More". */
  more: boolean
}

/**
 * The short menu beside every console page. More than twenty pages in one
 * list is more than anybody reads, so it names the everyday ones and leaves
 * the rest to the page behind "More". A role with only a few pages sees all of
 * them, and somebody without a farm yet only what works without one. `used`
 * names the pages this farm has something on, such as herds.
 */
export function everydayMenu(holding: Holding | null, current: string, options: { staff?: boolean, chosen?: boolean, used?: ReadonlySet<string> } = {}): EverydayMenu {
  const groups = consoleMenu(holding, current, options.staff, options.chosen)
  const staff = groups.filter(group => group.id === 'admin').flatMap(group => group.sections)
  const open = groups.filter(group => group.id !== 'admin').flatMap(group => group.sections)
  const named = (ids: readonly string[]): ConsoleSection[] => ids.flatMap(id => open.filter(section => section.id === id))
  let everyday = !holding && !options.staff
    ? named(['overview', 'notifications', 'account'])
    : named(EVERYDAY).filter(section => !ONLY_WHEN_USED.has(section.id) || section.id === current || options.used?.has(section.id))
  if (holding && everyday.length < PHONE_ITEMS)
    everyday = open
  if (!holding && options.staff)
    everyday = open
  const listed = new Set([...staff, ...everyday].map(section => section.id))
  return {
    staff,
    everyday,
    here: open.find(section => section.id === current && !listed.has(section.id)) ?? null,
    more: Boolean(holding || options.staff) && open.some(section => !listed.has(section.id)),
  }
}
