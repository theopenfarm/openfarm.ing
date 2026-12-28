import type { CLI } from '@stacksjs/types'
import process from 'node:process'
import { log } from '@stacksjs/cli'
import { ExitCode } from '@stacksjs/types'
import { sendAdministratorPasswordLink } from '../Support/staff-password-link'

/** `buddy staff:password-link`, for an administrator whose account somebody else made. */
export default function (cli: CLI) {
  cli
    .command('staff:password-link <email>', 'Email an administrator a link to choose their password')
    .example('buddy staff:password-link anna@example.com')
    .action(async (email: string) => {
      let code: number = ExitCode.FatalError
      try {
        const outcome = await sendAdministratorPasswordLink(String(email))
        if (outcome === 'sent') {
          log.success(`${email} was sent a link to choose a password. It works once, for 48 hours.`)
          code = ExitCode.Success
        }
        else {
          log.error(outcome === 'unknown' ? `${email} is not an administrator. Nothing was sent.` : `${email} was sent a link a moment ago. Try again in a minute.`)
        }
      }
      catch (error) {
        log.error(`staff:password-link failed: ${error instanceof Error ? error.message : String(error)}`)
      }
      await log.flush()
      process.exit(code)
    })
}
