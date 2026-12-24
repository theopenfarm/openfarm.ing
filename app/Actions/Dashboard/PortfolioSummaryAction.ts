import { Action } from '@stacksjs/actions'
import { rateLimit } from '@stacksjs/router'
import { accessibleFarmsFor, allowedFieldIdsForScope, detectionTotals, fieldScope, fieldsFor, flightTotals, hasHoldingScopePermission } from '../../Support/dashboard'
import { securitySummaryFor } from '../../Support/security/incidents'
import { userFromNativeRequest } from '../../Support/session'

const PRIVATE_JSON = { 'Cache-Control': 'private, no-store', 'Vary': 'Cookie, Authorization' }

export const PortfolioSummaryAction = new Action({
  name: 'PortfolioSummaryAction',
  description: 'Return cooperative multi-holding rollup across all owned and delegated holdings',
  method: 'GET',

  async handle(request: RequestInstance) {
    await rateLimit('portfolio-summary', 60).per('minute')
    const farmer = await userFromNativeRequest(request as unknown as { headers: Headers })
    if (!farmer?.id)
      return Response.json({ ok: false, message: 'Sign in required.' }, { status: 401, headers: PRIVATE_JSON })

    // Staff can look at every holding there is; those are not their portfolio.
    const holdings = (await accessibleFarmsFor(Number(farmer.id), farmer.email, farmer.emailVerified)).filter(holding => holding.accessVia !== 'staff')
    const rows = await Promise.all(holdings.map(async (h) => {
      const canViewFmis = hasHoldingScopePermission(h, 'fmis:read')
      const canViewFleet = hasHoldingScopePermission(h, 'fleet:read')
      const canViewSecurity = hasHoldingScopePermission(h, 'security:read')
      // Each figure is scoped by the permission it needs: an empty list means
      // no field at all, and null the whole holding.
      const fieldIds = fieldScope(allowedFieldIdsForScope(h, 'fields:read'))
      const detectionIds = fieldScope(allowedFieldIdsForScope(h, 'detections:read'))
      const flightIds = fieldScope(allowedFieldIdsForScope(h, 'flights:read'))
      const [fields, detectionCounts, flightCounts, sec] = await Promise.all([
        canViewFmis ? fieldsFor(h.id, fieldIds) : Promise.resolve([]),
        canViewFmis ? detectionTotals(h.id, detectionIds) : Promise.resolve(null),
        canViewFleet ? flightTotals(h.id, flightIds) : Promise.resolve(null),
        canViewSecurity ? securitySummaryFor(h.id) : Promise.resolve(null),
      ])
      const openDetections = detectionCounts ? detectionCounts.open : null
      const scheduledFlights = flightCounts ? flightCounts.scheduled : null
      const scopedHectares = fieldIds
        ? fields.reduce((acc, f) => acc + Number(f.hectares ?? 0), 0)
        : (canViewFmis ? (h.hectares || fields.reduce((acc, f) => acc + Number(f.hectares ?? 0), 0)) : 0)
      return {
        farmId: h.id,
        name: h.name,
        region: h.region,
        hectares: scopedHectares,
        accessVia: h.accessVia,
        role: h.role,
        fieldCount: canViewFmis ? fields.length : null,
        openDetections,
        scheduledFlights,
        securityMode: sec ? sec.mode : null,
        openSecurityIncidents: sec ? sec.openIncidents : null,
        sensorsOnline: sec ? sec.sensorsOnline : null,
        sensorsTotal: sec ? sec.sensorsTotal : null,
      }
    }))

    const totalHectares = Math.round(rows.reduce((acc, r) => acc + Number(r.hectares ?? 0), 0) * 10) / 10
    // Null when this person may look at no holding's security: that is not "none open".
    const counted = rows.filter(r => r.openSecurityIncidents !== null)
    const totalOpenIncidents = counted.length > 0 ? counted.reduce((acc, r) => acc + Number(r.openSecurityIncidents), 0) : null

    return Response.json({
      ok: true,
      data: {
        holdingCount: rows.length,
        totalHectares,
        totalOpenIncidents,
        holdings: rows,
      },
    }, { headers: PRIVATE_JSON })
  },
})
