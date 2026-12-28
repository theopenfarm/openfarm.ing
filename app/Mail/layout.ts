import type { EmailTemplateReference, TemplateVariables } from '@stacksjs/email'
import { template } from '@stacksjs/email'
import { log } from '@stacksjs/logging'

/**
 * The designed version of an email whose plain text is written already, or
 * nothing when it cannot be laid out: the email then goes out as text rather
 * than not at all.
 */
export async function layOut(name: EmailTemplateReference, subject: string, variables: TemplateVariables): Promise<string | undefined> {
  try {
    return (await template(name, { subject, variables })).html || undefined
  }
  catch (error) {
    log.error(`[mail] ${name} could not be laid out and goes out as text: ${error instanceof Error ? error.message : String(error)}`)
    return undefined
  }
}
