import { Action } from '@stacksjs/actions'
import SendWelcomeEmailJob from '../Jobs/SendWelcomeEmail'

interface WelcomePayload {
  to?: unknown
  email?: unknown
  name?: unknown
  locale?: unknown
  get?: (key: string) => unknown
}

function readField(input: WelcomePayload | null | undefined, key: 'to' | 'email' | 'name' | 'locale'): string {
  if (!input)
    return ''
  if (typeof input.get === 'function')
    return String(input.get(key) ?? '')
  return String(input[key] ?? '')
}

export default new Action({
  name: 'SendWelcomeEmail',
  description: 'Sends a welcome email to newly registered users',

  async handle(request: RequestInstance | WelcomePayload) {
    const payload = request as WelcomePayload
    const to = (readField(payload, 'to') || readField(payload, 'email')).trim().toLowerCase()
    const name = readField(payload, 'name').trim()
    const locale = readField(payload, 'locale').trim()

    if (!to)
      return { success: false, message: 'No recipient email provided' }

    await SendWelcomeEmailJob.dispatch({ email: to, name, locale })

    return {
      success: true,
      message: `Welcome email queued for ${to}`,
    }
  },
})
