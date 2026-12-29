import type { EmailMessage } from '@stacksjs/types'
import { AsyncLocalStorage } from 'node:async_hooks'
import { mail } from '@stacksjs/email'
import { log } from '@stacksjs/logging'

/** The app's version of an email, or null to send the framework's own. */
type Reword = (message: EmailMessage) => Promise<Pick<EmailMessage, 'subject' | 'html' | 'text'> | null>

const rewording = new AsyncLocalStorage<Reword>()
const deliver = mail.sendOrFail.bind(mail)

mail.sendOrFail = async (message) => {
  const reword = rewording.getStore()
  if (!reword)
    return await deliver(message)
  let own: Awaited<ReturnType<Reword>> = null
  try {
    own = await reword(message)
  }
  catch (error) {
    log.error(`[framework-mail] the framework's own wording goes out instead: ${error instanceof Error ? error.message : String(error)}`)
  }
  return await deliver(own ? { ...message, ...own } : message)
}

/**
 * Run framework code that mails somebody itself, with the app's design and
 * language in place of its plain English. A changed address and a password
 * reset take no `notify` hook, unlike a password change, and doing their work
 * here instead would mean checking their tokens here too.
 *
 * Only mail sent by `work` is touched. These emails warn about an account
 * being taken over, so whatever goes wrong, the framework's version is sent.
 */
export function withOwnWording<T>(reword: Reword, work: () => Promise<T>): Promise<T> {
  return rewording.run(reword, work)
}
