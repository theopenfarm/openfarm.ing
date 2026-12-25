import { Action } from '@stacksjs/actions'
import { db } from '@stacksjs/database'
import { rateLimit } from '@stacksjs/router'
import { accessibleFarmsFor, hasHoldingScopePermission, scopedFieldIds } from '../../Support/dashboard'
import { canImpersonateUsers } from '../../Support/impersonation'
import { userFromNativeRequest } from '../../Support/session'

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

    const holdings = await accessibleFarmsFor(farmer.id, farmer.email, farmer.emailVerified)
    const canSupportView = Boolean(farmer.emailVerified) && !farmer.impersonation && await canImpersonateUsers(farmer.id)
    const primaryFarmId = holdings[0]?.id ?? null
    const farmSuffix = primaryFarmId ? `?farm=${primaryFarmId}` : ''
    const items: WorkspaceSearchItem[] = []

    // 1. Accessible holdings.
    for (const h of holdings) {
      if (matchesQuery(q, h.name, h.region, h.segment, 'holding', 'farm')) {
        items.push({
          id: `holding:${h.id}`,
          group: 'holding',
          title: h.name,
          subtitle: [h.region, h.hectares ? `${h.hectares} ha` : ''].filter(Boolean).join(' · '),
          href: `/dashboard?farm=${h.id}`,
          badge: h.accessVia === 'staff' ? 'Staff' : h.role,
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
        if (!q && sev !== 'high')
          continue
        if (matchesQuery(q, label, kind, sev, h.name, 'finding', 'detection')) {
          items.push({
            id: `finding:${h.id}:${Number(r.id)}`,
            group: 'finding',
            title: label,
            subtitle: `${h.name} · ${kind}`,
            href: `/dashboard/detections?farm=${h.id}#detection-${Number(r.id)}-name`,
            badge: sev,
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
          if (matchesQuery(q, fname, crop, h.name, 'field', 'parcel')) {
            items.push({
              id: `field:${h.id}:${Number(r.id)}`,
              group: 'field',
              title: fname,
              subtitle: `${h.name}${crop ? ` · ${crop}` : ''}${r.hectares ? ` · ${Number(r.hectares)} ha` : ''}`,
              href: `/dashboard/fields?farm=${h.id}`,
            })
          }
        }
      }
    }

    // 4. Key workspace destinations & quick actions.
    const primary = holdings[0] ?? null
    const pages: Array<WorkspaceSearchItem & { keywords: string, allowed: boolean }> = [
      { id: 'page:notifications', group: 'page', title: 'Notifications & push alerts', subtitle: 'Inbox, browser Web Push, email preferences & Live Activities', href: '/dashboard/notifications', keywords: 'notifications inbox bell push email snooze live activity', allowed: true },
      { id: 'page:high-findings', group: 'page', title: 'High-severity findings', subtitle: 'Open detections filtered to high severity first', href: primaryFarmId ? `/dashboard/detections?farm=${primaryFarmId}&severity=high` : '/dashboard/detections', badge: 'High', urgent: true, keywords: 'high severity findings detections urgent weed disease', allowed: !primary || scopedFieldIds(primary, 'detections:read')?.length !== 0 },
      { id: 'page:live-activities', group: 'page', title: 'Live Activities (Dynamic Island & Web Dock)', subtitle: 'Active shifts, herding drives, and live sortie preview', href: '/dashboard/notifications#live-activities', keywords: 'live activity dynamic island shift drive sortie preview', allowed: true },
      { id: 'page:portfolio', group: 'page', title: 'All holdings (Portfolio)', subtitle: 'Multi-holding operational overview & benchmarks', href: '/dashboard/portfolio', keywords: 'portfolio holdings all farms cooperative', allowed: true },
      { id: 'page:support-view', group: 'page', title: 'View as user (Audited support view)', subtitle: 'Inspect demo or customer accounts in read-only mode', href: '/dashboard/portfolio#support-view', badge: 'Admin', keywords: 'impersonate login as user support view demo account', allowed: canSupportView },
      { id: 'page:flights', group: 'page', title: 'Flights & schedule', subtitle: 'Upcoming sorties, history, and replays', href: `/dashboard/flights${farmSuffix}`, keywords: 'flights sorties calendar drone replay', allowed: !primary || scopedFieldIds(primary, 'flights:read')?.length !== 0 },
      { id: 'page:weather', group: 'page', title: 'Field weather & spray windows', subtitle: 'Spray-safe hours and frost night warnings', href: `/dashboard/weather${farmSuffix}`, keywords: 'weather spray window frost wind forecast', allowed: true },
      { id: 'page:security', group: 'page', title: 'Property security & compliance', subtitle: 'Incidents, lone worker timers, permits & EU scorecard', href: `/dashboard/security${farmSuffix}`, keywords: 'security alarm incident lone worker halt permit compliance', allowed: !primary || hasHoldingScopePermission(primary, 'security:read') },
      { id: 'page:herding', group: 'page', title: 'Automated herding & welfare', subtitle: 'Herd drives, grazing locks, and veterinary withdrawals', href: `/dashboard/herding${farmSuffix}`, keywords: 'herding livestock cattle sheep drive welfare', allowed: !primary || hasHoldingScopePermission(primary, 'herding:read') },
      { id: 'page:trees', group: 'page', title: 'Orchard trees & harvest boxes', subtitle: 'Adoptable trees, updates, and adopter shipments', href: `/dashboard/trees${farmSuffix}`, keywords: 'trees orchard adopt harvest shipment', allowed: !primary || scopedFieldIds(primary, 'fields:read')?.length !== 0 },
      { id: 'page:fleet', group: 'page', title: 'Fleet & airworthiness', subtitle: 'Drones, battery cycles, EASA logbook & contractor tickets', href: `/dashboard/fleet${farmSuffix}`, keywords: 'fleet drone airworthy battery contractor', allowed: !primary || hasHoldingScopePermission(primary, 'fleet:read') },
      { id: 'page:sustainability', group: 'page', title: 'Sustainability & GAP', subtitle: 'Input savings, spray journal & insurer certificate', href: `/dashboard/sustainability${farmSuffix}`, keywords: 'sustainability gap spray journal nitrogen herbicide', allowed: !primary || hasHoldingScopePermission(primary, 'sustainability:read') },
      { id: 'page:integrations', group: 'page', title: 'Alerts & connections', subtitle: 'Quiet hours, deputy routing, webhooks & API keys', href: `/dashboard/integrations${farmSuffix}`, keywords: 'integrations webhooks api keys quiet hours deputy routing', allowed: !primary || hasHoldingScopePermission(primary, 'webhooks:manage') },
      { id: 'page:account', group: 'page', title: 'Account, 2FA & privacy', subtitle: 'Profile, two-factor auth, weekly digest & GDPR export', href: '/account', keywords: 'account profile password 2fa two factor gdpr digest', allowed: true },
    ]

    for (const p of pages) {
      if (!p.allowed)
        continue
      if (matchesQuery(q, p.title, p.subtitle, p.keywords)) {
        const { keywords: _k, allowed: _a, ...item } = p
        items.push(item)
      }
    }

    return Response.json({ ok: true, items: items.slice(0, 24) }, { status: 200, headers: PRIVATE_JSON })
  },
})
