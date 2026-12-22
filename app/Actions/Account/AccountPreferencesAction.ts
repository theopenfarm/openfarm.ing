import { Action } from '@stacksjs/actions'
import { acceptAccountForm, accountHolder, refuseAccountForm } from '../../Support/account-form'
import { saveAccountPreferences } from '../../Support/account-preferences'
import { siteLocale } from '../../Support/translations'

/** `POST /api/account/preferences`: the language of the account's mail, and whether the weekly digest comes. */
export default new Action({
  name: 'AccountPreferencesAction',
  description: 'Choose the language of account mail and whether the weekly digest is sent',
  method: 'POST',

  async handle(request: RequestInstance) {
    const farmer = await accountHolder(request, 'account-preferences', 60)
    if (farmer instanceof Response)
      return farmer
    const locale = String(request.get('locale') ?? '')
    if (siteLocale(locale) !== locale)
      return refuseAccountForm(request, 'language', 422, 'Choose one of the site\'s languages: en, de or nl.')
    // An unticked checkbox is not sent, so its absence is the choice.
    await saveAccountPreferences(farmer.id, { locale: siteLocale(locale), weeklyDigest: ['1', 'true'].includes(String(request.get('weekly_digest') ?? '')) })
    return acceptAccountForm(request, 'preferences_saved', 'Preferences saved.')
  },
})
