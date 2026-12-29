import { Action } from '@stacksjs/actions'
import { log } from '@stacksjs/logging'
import { holdingId } from '../../Support/farmer-ownership'
import { approveClaim, rejectClaim } from '../../Support/farms/claims'
import { locateListing } from '../../Support/farms/location'
import { decideListing, decideReport } from '../../Support/farms/moderation'
import { notifyClaimDecided, notifyListingDecided, notifyReportsDecided } from '../../Support/farms/notifications'
import { answer, staffPosting } from '../../Support/farms/request'
import { auditHoldingAction } from '../../Support/holding-request'

/** Staff decisions, on `/dashboard/community`. */

const PAGE = '/dashboard/community'
const LIST = '/dashboard/directory'
const GONE = { e: 'gone', status: 409, message: 'That was decided already.' } as const

/** `POST /api/dashboard/community/claims/{id}` with `decision` approve or reject. */
export const FarmClaimDecideAction = new Action({
  name: 'FarmClaimDecideAction',
  description: 'Approve or reject a claim on a farm',
  method: 'POST',

  async handle(request: RequestInstance) {
    const staff = await staffPosting(request)
    if (staff instanceof Response)
      return staff
    const claimId = holdingId(request.getParam('id'))
    const decision = request.get('decision')
    if (!claimId || (decision !== 'approve' && decision !== 'reject'))
      return answer(request, PAGE, GONE)
    if (decision === 'reject') {
      if (!await rejectClaim(claimId, Number(staff.id), request.get('note')))
        return answer(request, PAGE, GONE)
      log.info(`[farms] claim ${claimId} rejected by staff ${staff.id}`)
      await notifyClaimDecided(claimId)
      return answer(request, PAGE, { ok: 'rejected' })
    }
    const outcome = await approveClaim(claimId, Number(staff.id))
    if (!outcome.ok) {
      const e = outcome.reason === 'taken' || outcome.reason === 'limit' || outcome.reason === 'holding' ? outcome.reason : 'gone'
      return answer(request, PAGE, { e, status: 409, message: 'This claim cannot be approved any more.' })
    }
    auditHoldingAction(request as unknown as { headers: Headers }, staff, outcome.farmId, { action: 'farm_page.claimed', target: `farm_profile:${outcome.profileId}`, outcome: 'allow' })
    await notifyClaimDecided(claimId)
    return answer(request, PAGE, { ok: 'approved', body: { farmId: outcome.farmId } })
  },
})

const LISTING_ANSWERS = { approve: 'listed', decline: 'declined', hide: 'hidden', restore: 'restored' } as const

/** `POST /api/dashboard/community/listings/{id}` with `decision` approve, decline, hide or restore. */
export const FarmListingDecideAction = new Action({
  name: 'FarmListingDecideAction',
  description: 'Put a suggested farm online, decline it, or hide or restore a page',
  method: 'POST',

  async handle(request: RequestInstance) {
    const staff = await staffPosting(request)
    if (staff instanceof Response)
      return staff
    // The list of every farm page has the same buttons, and leads back to itself.
    const page = request.get('from') === 'directory' ? LIST : PAGE
    const profileId = holdingId(request.getParam('id'))
    const decision = (['approve', 'decline', 'hide', 'restore'] as const).find(value => value === request.get('decision'))
    if (!profileId || !decision || !await decideListing(profileId, decision))
      return answer(request, page, GONE)
    log.info(`[farms] listing ${profileId}: ${decision} by staff ${staff.id}`)
    // By its town, which the listing names anyway. Without an answer it is simply not on the map.
    if (decision === 'approve')
      await locateListing(profileId)
    if (decision === 'approve' || decision === 'decline')
      await notifyListingDecided(profileId)
    return answer(request, page, { ok: LISTING_ANSWERS[decision] })
  },
})

const REPORT_ANSWERS = { dismiss: 'dismissed', hide: 'hidden', release: 'released' } as const

/** `POST /api/dashboard/community/reports/{id}` with `decision` dismiss, hide or release. */
export const FarmReportDecideAction = new Action({
  name: 'FarmReportDecideAction',
  description: 'Settle a report about a farm page',
  method: 'POST',

  async handle(request: RequestInstance) {
    const staff = await staffPosting(request)
    if (staff instanceof Response)
      return staff
    const reportId = holdingId(request.getParam('id'))
    const decision = (['dismiss', 'hide', 'release'] as const).find(value => value === request.get('decision'))
    const outcome = reportId && decision ? await decideReport(reportId, Number(staff.id), decision) : null
    if (!outcome || !decision)
      return answer(request, PAGE, GONE)
    log.info(`[farms] report ${reportId}: ${decision} by staff ${staff.id}`)
    if (outcome.formerFarmId && decision !== 'dismiss')
      auditHoldingAction(request as unknown as { headers: Headers }, staff, outcome.formerFarmId, { action: decision === 'release' ? 'farm_page.released' : 'farm_page.hidden', target: `farm_profile:${outcome.profileId}:${outcome.subject}`, outcome: 'allow' })
    await notifyReportsDecided(outcome.settled, outcome.formerFarmId)
    return answer(request, PAGE, { ok: REPORT_ANSWERS[decision] })
  },
})
