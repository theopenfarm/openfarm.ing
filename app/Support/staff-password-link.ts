import { passwordResets } from '@stacksjs/auth'
import { sendPasswordResetEmail } from '../Mail/AccountEmails'
import { savedAccountLocale } from './account-preferences'
import { listAdministrators } from './staff-invitations'

const HOURS_VALID = 48

/**
 * Email an administrator a link to choose their password, for an account that
 * was made for them. It works once. A password they have already stays good
 * until they choose another. `wait` means that one went out a moment ago.
 */
export async function sendAdministratorPasswordLink(address: string, now = new Date()): Promise<'sent' | 'unknown' | 'wait'> {
  const email = address.trim().toLowerCase()
  const person = (await listAdministrators()).find(admin => admin.email.toLowerCase() === email)
  if (!person)
    return 'unknown'
  const locale = await savedAccountLocale(person.id) ?? 'en'
  const sent = await passwordResets(person.email).sendEmail({
    purpose: 'setup',
    expiresAt: new Date(now.getTime() + HOURS_VALID * 3_600_000),
    deliver: delivery => sendPasswordResetEmail(delivery, locale),
  })
  return sent ? 'sent' : 'wait'
}
