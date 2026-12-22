import { Action } from '@stacksjs/actions'
import { displayNameMessage, displayNameProblem, normalizeDisplayName } from '@stacksjs/auth'
import { db } from '@stacksjs/database'
import { acceptAccountForm, accountHolder, refuseAccountForm } from '../../Support/account-form'

/** `POST /api/account/name`: the signed-in person corrects their own name, under the rule sign-up applies. */
export default new Action({
  name: 'AccountNameAction',
  description: 'Change the name on the signed-in account',
  method: 'POST',

  async handle(request: RequestInstance) {
    const farmer = await accountHolder(request, 'account-name', 30)
    if (farmer instanceof Response)
      return farmer
    const problem = displayNameProblem(request.get('name'))
    if (problem)
      return refuseAccountForm(request, 'name', 422, displayNameMessage(problem))
    await db.updateTable('users').set({ name: normalizeDisplayName(request.get('name')), updated_at: new Date().toISOString() }).where('id', '=', farmer.id).execute()
    return acceptAccountForm(request, 'name_saved', 'Name saved.')
  },
})
