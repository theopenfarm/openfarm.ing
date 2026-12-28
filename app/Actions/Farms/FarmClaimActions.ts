import { Action } from '@stacksjs/actions'
import { requestLocale } from '../../Support/account-preferences'
import { holdingId } from '../../Support/farmer-ownership'
import { fileClaim, verifyClaim, withdrawClaim } from '../../Support/farms/claims'
import { notifyClaimDecided, notifyStaff, queueFarmEmail } from '../../Support/farms/notifications'
import { cleanSlug, publicProfile } from '../../Support/farms/profiles'
import { answer, holdingsOf, personPosting, slugParam } from '../../Support/farms/request'
import { auditHoldingAction } from '../../Support/holding-request'

const FILE_REFUSALS = {
  unclaimable: { status: 409, message: 'This farm cannot be claimed.' },
  method: { status: 422, message: 'That way of proving it is not open for this farm.' },
  message: { status: 422, message: 'Say in at least 20 characters how you are connected to the farm.' },
  phone: { status: 422, message: 'The phone number cannot be read.' },
  holding: { status: 409, message: 'That holding is not yours, or has a public page already.' },
  too_many: { status: 429, message: 'Enough codes were sent to this farm today. Try again tomorrow or ask us to check.' },
} as const

const VERIFY_REFUSALS = {
  none: { status: 404, message: 'There is no open claim to prove.' },
  code: { status: 422, message: 'That is not the code we sent.' },
  expired: { status: 410, message: 'The code has expired, or has not been sent yet.' },
  attempts: { status: 429, message: 'Too many wrong codes. Start the claim again.' },
  website: { status: 422, message: 'The file was not found on the farm\'s website.' },
  taken: { status: 409, message: 'Somebody else has claimed this farm in the meantime.' },
  limit: { status: 409, message: 'Your account runs as many holdings as it can.' },
  holding: { status: 409, message: 'The holding you chose has a public page by now.' },
} as const

const claimPage = (request: RequestInstance) => `/farms/claim?farm=${slugParam(request) || cleanSlug(request.get('farm'))}`

/** `POST /api/farm-profiles/{slug}/claim` */
export const FarmClaimAction = new Action({
  name: 'FarmClaimAction',
  description: 'Claim a listed farm, or ask to have one\'s own page verified',
  method: 'POST',

  async handle(request: RequestInstance) {
    const page = claimPage(request)
    const person = await personPosting(request, ['farm-claim', 10, 'hour'], page, { verified: true })
    if (person instanceof Response)
      return person
    const holdings = await holdingsOf(person)
    const filed = await fileClaim(Number(person.id), [...new Set([...holdings.owned.map(holding => holding.id), ...holdings.runs])], {
      slug: slugParam(request),
      method: request.get('method'),
      role: request.get('role'),
      message: request.get('message'),
      phone: request.get('phone'),
      targetFarmId: holdingId(request.get('target_farm_id')),
    })
    if (!filed.ok)
      return answer(request, page, { e: filed.reason, ...FILE_REFUSALS[filed.reason] })
    const { claim } = filed
    if (claim.method === 'email')
      await queueFarmEmail({ kind: 'claim_code', claimId: claim.id, locale: requestLocale(request) })
    if (claim.method === 'review')
      await notifyStaff('claim', claim.id, (await publicProfile(slugParam(request)))?.name ?? '')
    return answer(request, page, { ok: 'filed', status: 201, body: { id: claim.id, method: claim.method, ...(claim.websiteToken ? { websiteToken: claim.websiteToken } : {}) } })
  },
})

/** `POST /api/farm-profiles/claims/{id}/verify` */
export const FarmClaimVerifyAction = new Action({
  name: 'FarmClaimVerifyAction',
  description: 'Prove an open claim with the code or the file on the website',
  method: 'POST',

  async handle(request: RequestInstance) {
    const page = claimPage(request)
    const person = await personPosting(request, ['farm-claim-verify', 20, 'hour'], page, { verified: true })
    if (person instanceof Response)
      return person
    const claimId = holdingId(request.getParam('id'))
    const outcome = claimId ? await verifyClaim(claimId, Number(person.id), request.get('code')) : { ok: false as const, reason: 'none' as const }
    if (!outcome.ok)
      return answer(request, page, { e: outcome.reason, ...VERIFY_REFUSALS[outcome.reason] })
    auditHoldingAction(request as unknown as { headers: Headers }, person, outcome.farmId, { action: 'farm_page.claimed', target: `farm_profile:${outcome.profileId}`, outcome: 'allow' })
    await notifyClaimDecided(claimId!)
    return answer(request, `/dashboard/profile?farm=${outcome.farmId}`, { ok: 'claimed', body: { farmId: outcome.farmId, slug: outcome.slug } })
  },
})

/** `POST /api/farm-profiles/claims/{id}/withdraw` */
export const FarmClaimWithdrawAction = new Action({
  name: 'FarmClaimWithdrawAction',
  description: 'Withdraw one\'s own open claim',
  method: 'POST',

  async handle(request: RequestInstance) {
    const page = claimPage(request)
    const person = await personPosting(request, ['farm-claim', 10, 'hour'], page)
    if (person instanceof Response)
      return person
    const claimId = holdingId(request.getParam('id'))
    return claimId && await withdrawClaim(claimId, Number(person.id))
      ? answer(request, page, { ok: 'withdrawn' })
      : answer(request, page, { e: 'none', ...VERIFY_REFUSALS.none })
  },
})
