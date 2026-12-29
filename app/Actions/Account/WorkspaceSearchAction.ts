import { Action } from '@stacksjs/actions'
import { db } from '@stacksjs/database'
import { rateLimit } from '@stacksjs/router'
import { requestLocale } from '../../Support/account-preferences'
import { consoleMenu } from '../../Support/console-sections'
import { accessibleFarmsFor, scopedFieldIds } from '../../Support/dashboard'
import { canImpersonateUsers } from '../../Support/impersonation'
import { userFromNativeRequest } from '../../Support/session'
import { isVerifiedStaff } from '../../Support/staff-access'
import type { SiteLocale } from '../../Support/translations'
import { formatFigure, translationsFor } from '../../Support/translations'

const PRIVATE_JSON: Record<string, string> = {
  'Cache-Control': 'private, no-store',
  'Vary': 'Cookie, Authorization',
}

export interface WorkspaceSearchItem {
  id: string
  group: 'holding' | 'finding' | 'field' | 'page'
  title: string
  subtitle: string
  href: string
  badge?: string
  urgent?: boolean
}

function matchesQuery(q: string, ...parts: Array<string | null | undefined>): boolean {
  if (!q)
    return true
  const hay = parts.filter(Boolean).join(' ').toLowerCase()
  return q.split(/\s+/).filter(Boolean).every(term => hay.includes(term))
}

/** English words a console page is also found by, whatever language the site is in. */
const PAGE_WORDS: Record<string, string> = {
  overview: 'overview dashboard home',
  notifications: 'notifications inbox bell push email snooze',
  flights: 'flights sorties calendar drone replay',
  detections: 'findings detections weed disease pest',
  weather: 'weather spray window frost wind forecast',
  herding: 'herding livestock cattle sheep drive welfare',
  security: 'security alarm incident lone worker halt permit compliance',
  fields: 'fields parcels land herds boundary',
  seasons: 'seasons crop history yield margin rotation',
  trees: 'trees orchard adopt harvest shipment',
  sustainability: 'sustainability cap gap spray journal nitrogen herbicide',
  planning: 'planning route survey plan',
  surveys: 'surveys evidence results',
  drone: 'drone connect setup pair',
  capabilities: 'capabilities features services',
  fleet: 'fleet drone airworthy battery contractor maintenance',
  profile: 'public farm page profile photos opening hours news posts reviews followers',
  team: 'team access invite role delegation',
  integrations: 'integrations webhooks api keys quiet hours deputy routing',
  portfolio: 'portfolio holdings all farms cooperative',
  report: 'field report',
  community: 'community claims reports suggested farms moderation',
  account: 'account settings profile password 2fa two factor gdpr digest',
}

/** The console's pages by the names the menu gives them. */
function pageNames(locale: SiteLocale): Record<string, string> {
  const copy = translationsFor(locale)
  const { dashboard } = copy
  return {
    ...Object.fromEntries(['overview', 'flights', 'weather', 'planning', 'surveys', 'detections', 'herding', 'security', 'sustainability', 'fleet', 'fields', 'seasons', 'trees', 'profile', 'team', 'integrations', 'portfolio', 'community']
      .map(id => [id, (dashboard as unknown as Record<string, string>)[id]!])),
    notifications: copy.notificationsCenter.navLabel,
    drone: copy.droneConsole.heading,
    capabilities: copy.capabilities.title,
    report: copy.nav.fieldReport,
    account: dashboard.settings,
  }
}

/**
 * `GET /api/workspace/search`
 *
 * Tenant-scoped command-palette search across the signed-in user's accessible
 * holdings, fields, open findings, and console destinations.
 */
export const WorkspaceSearchAction = new Action({
  name: 'WorkspaceSearchAction',
  description: 'Search accessible holdings, fields, open findings, and console sections for the command palette',
  method: 'GET',

  async handle(request: RequestInstance) {
    await rateLimit('workspace-search', 120).per('minute')

    const farmer = await userFromNativeRequest(request as unknown as { headers: Headers, method?: string, url?: string })
    if (!farmer?.id)
      return Response.json({ ok: false, code: 'unauthorized', message: 'Sign in required.' }, { status: 401, headers: PRIVATE_JSON })

    const rawUrl = String((request as unknown as { url?: string }).url ?? '')
    let q = ''
    try {
      q = (new URL(rawUrl, 'https://openfarm.ing').searchParams.get('q') ?? '').trim().toLowerCase().slice(0, 80)
    }
    catch {}

    const locale = requestLocale(request)
    const copy = translationsFor(locale)
    const labels = copy.enums as unknown as Record<string, Record<string, string>>
    const holdings = await accessibleFarmsFor(farmer.id, farmer.email, farmer.emailVerified)
    const canSupportView = Boolean(farmer.emailVerified) && !farmer.impersonation && await canImpersonateUsers(farmer.id)
    const primaryFarmId = holdings[0]?.id ?? null
    const farmSuffix = primaryFarmId ? `?farm=${primaryFarmId}` : ''
    const items: WorkspaceSearchItem[] = []

    // 1. Accessible holdings.
    for (const h of holdings) {
      if (matchesQuery(q, h.name, h.region, h.segment, 'holding', 'farm', copy.dashboard.menuHolding)) {
        items.push({
          id: `holding:${h.id}`,
          group: 'holding',
          title: h.name,
          subtitle: [h.region, h.hectares ? `${formatFigure(h.hectares, locale)} ha` : ''].filter(Boolean).join(' · '),
          href: `/dashboard?farm=${h.id}`,
          badge: labels.teamRole![h.accessVia === 'staff' ? 'staff' : h.role],
        })
      }
    }

    // 2. Open findings (worst first, strictly scoped to readable fields).
    for (const h of holdings.slice(0, 8)) {
      const detScope = scopedFieldIds(h, 'detections:read')
      if (detScope?.length === 0)
        continue
      let query = db.selectFrom('detections')
        .select(['id', 'field_id', 'label', 'kind', 'severity'])
        .where('farm_id', '=', h.id)
        .where('status', 'in', ['open', 'review', 'confirmed'])
        .orderBy('id', 'desc')
        .limit(q ? 30 : 8)
      if (detScope !== null)
        query = query.where('field_id', 'in', detScope)
      const rows = await Promise.resolve(query.execute() as Promise<Array<Record<string, unknown>>>).catch(() => [])
      rows.sort((a, b) => Number(b.severity === 'high') - Number(a.severity === 'high'))
      for (const r of rows) {
        const label = String(r.label ?? '')
        const kind = String(r.kind ?? '')
        const sev = String(r.severity ?? 'medium')
        const kindName = labels.detectionKind![kind] ?? kind
        const severityName = labels.detectionSeverity![sev] ?? sev
        if (!q && sev !== 'high')
          continue
        if (matchesQuery(q, label, kind, kindName, sev, severityName, h.name, 'finding', 'detection', copy.dashboard.detections)) {
          items.push({
            id: `finding:${h.id}:${Number(r.id)}`,
            group: 'finding',
            title: label,
            subtitle: `${h.name} · ${kindName}`,
            href: `/dashboard/detections?farm=${h.id}#detection-${Number(r.id)}-name`,
            badge: severityName,
            urgent: sev === 'high',
          })
        }
      }
    }

    // 3. Fields / parcels across accessible holdings.
    if (q.length >= 2) {
      for (const h of holdings.slice(0, 8)) {
        const fieldScope = scopedFieldIds(h, 'fields:read')
        if (fieldScope?.length === 0)
          continue
        let query = db.selectFrom('fields')
          .select(['id', 'name', 'crop', 'hectares'])
          .where('farm_id', '=', h.id)
          .where('deleted_at', 'is', null)
          .limit(30)
        if (fieldScope !== null)
          query = query.where('id', 'in', fieldScope)
        const rows = await Promise.resolve(query.execute() as Promise<Array<Record<string, unknown>>>).catch(() => [])
        for (const r of rows) {
          const fname = String(r.name ?? '')
          const crop = String(r.crop ?? '')
          if (matchesQuery(q, fname, crop, h.name, 'field', 'parcel', copy.dashboard.fields)) {
            items.push({
              id: `field:${h.id}:${Number(r.id)}`,
              group: 'field',
              title: fname,
              subtitle: `${h.name}${crop ? ` · ${crop}` : ''}${r.hectares ? ` · ${formatFigure(Number(r.hectares), locale)} ha` : ''}`,
              href: `/dashboard/fields?farm=${h.id}`,
            })
          }
        }
      }
    }

    // 4. The pages of the console's own menu, so a search never offers one the menu hides.
    const names = pageNames(locale)
    const groupNames: Record<string, string> = { today: copy.dashboard.menuToday, land: copy.dashboard.menuLand, equipment: copy.dashboard.menuEquipment, holding: copy.dashboard.menuHolding }
    const pageWords: Record<string, string> = copy.commandPalette.words
    const primary = holdings[0] ?? null
    const offer = (item: Omit<WorkspaceSearchItem, 'group'>, words: string) => {
      if (matchesQuery(q, item.title, item.subtitle, words))
        items.push({ ...item, group: 'page' })
    }
    if (primary && scopedFieldIds(primary, 'detections:read')?.length !== 0)
      offer({ id: 'page:high-findings', title: copy.commandPalette.highFindings, subtitle: names.detections!, href: `/dashboard/detections?farm=${primary.id}&severity=high`, badge: labels.detectionSeverity!.high, urgent: true }, 'high severity findings urgent')
    if (canSupportView)
      offer({ id: 'page:support-view', title: copy.commandPalette.supportView, subtitle: copy.commandPalette.supportViewNote, href: '/dashboard/portfolio#support-view' }, 'impersonate login as user support view demo account')
    for (const group of consoleMenu(primary, '', await isVerifiedStaff(farmer))) {
      for (const section of group.sections)
        offer({ id: `page:${section.id}`, title: names[section.id]!, subtitle: groupNames[group.id]!, href: section.everyHolding ? section.href : `${section.href}${farmSuffix}` }, `${PAGE_WORDS[section.id]} ${pageWords[section.id] ?? ''}`)
    }

    return Response.json({ ok: true, items: items.slice(0, 24) }, { status: 200, headers: PRIVATE_JSON })
  },
})
