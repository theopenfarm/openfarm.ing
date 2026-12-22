import { Action } from '@stacksjs/actions'
import { rateLimit } from '@stacksjs/router'
import { robustnessOf } from '../../Support/herding/robustness'
import { scenario } from '../../Support/herding/scenarios'

/**
 * `GET /api/herding/playground/robustness?scenario=rotation`
 *
 * Public deterministic multi-seed Monte Carlo proof for any canonical
 * playground scenario (6 perturbed wind/slope/formation trials), worked
 * out at deploy and edge-cacheable for 24 h.
 */
export default new Action({
  name: 'HerdingPlaygroundRobustnessAction',
  description: 'Return cached deterministic multi-seed Monte Carlo safety and Stockmanship proof for a playground scenario',
  method: 'GET',

  async handle(request: RequestInstance) {
    await rateLimit('herding-playground-robustness', 30).per('minute')

    const slug = String(request.get('scenario') ?? 'rotation').replace(/[^a-z0-9-]/gi, '')
    const world = scenario(slug)
    if (!world)
      return Response.json({ success: false, message: 'Unknown scenario.' }, { status: 404, headers: { 'Cache-Control': 'no-store' } })

    const payload = {
      schema: 'openfarming.herding.robustness.v1',
      deterministic: true,
      ...await robustnessOf(world),
    }

    return Response.json(payload, {
      status: 200,
      headers: { 'Cache-Control': 'public, max-age=3600, s-maxage=86400, stale-while-revalidate=86400' },
    })
  },
})
