import { Action } from '@stacksjs/actions'
import { Auth } from '@stacksjs/auth'
import { log } from '@stacksjs/logging'
import { listPlanningFields } from '../../Support/drone/planning-fields'
import { currentPlanningSession, planningResponseHeaders } from '../../Support/drone/planning-session'
import { holdingId } from '../../Support/farmer-ownership'

const unauthorized = () => Response.json({ error: 'farmer-session-required' }, { status: 401, headers: planningResponseHeaders })

export default new Action({
  name: 'DronePlanningFieldsAction',
  description: 'List current fields available to the signed-in planning operator',
  method: 'GET',
  async handle(request: RequestInstance) {
    try {
      const session = await currentPlanningSession(request)
      if (!session)
        return unauthorized()
      const fields = await listPlanningFields(session.principal)
      if (holdingId((await Auth.getUserFromToken(session.token))?.id) !== session.principal)
        return unauthorized()
      return Response.json({ data: fields }, { headers: planningResponseHeaders })
    }
    catch (error) {
      log.warn(`Drone planning fields unavailable: ${error instanceof Error ? error.message : String(error)}`)
      return Response.json({ error: 'planner-unavailable' }, { status: 503, headers: planningResponseHeaders })
    }
  },
})
