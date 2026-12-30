import type { CLI } from '@stacksjs/types'
import process from 'node:process'
import { log } from '@stacksjs/cli'
import { ExitCode } from '@stacksjs/types'
import { provisionSuperAdmin } from '../Support/staff-provision'

/** `buddy staff:provision`, creates or upgrades a verified super-admin with a forced first-login password change. */
export default function (cli: CLI) {
  cli
    .command('staff:provision <email>', 'Create or upgrade a verified super-admin account that must set its own password on next login')
    .option('--name <name>', 'Display name for the administrator', { default: '' })
    .option('--password <password>', 'Temporary password (a strong random one is generated when omitted)', { default: '' })
    .option('--skip-password-change', 'Do not require a password change on next login', { default: false })
    .example('buddy staff:provision max@openfarm.ing --name Max')
    .action(async (email: string, options?: { name?: string, password?: string, skipPasswordChange?: boolean }) => {
      let code: number = ExitCode.FatalError
      try {
        const result = await provisionSuperAdmin({
          email,
          name: options?.name,
          password: options?.password,
          requirePasswordChange: !options?.skipPasswordChange,
        })
        const action = result.created ? 'Created' : 'Upgraded'
        log.success(`${action} super-admin ${result.email} (#${result.userId}, ${result.name}).`)
        log.info('Roles: admin (web), super-admin (platform)')
        log.info(`Password change required on next login: ${result.passwordChangeRequired ? 'yes' : 'no'}`)
        process.stdout.write(`Temporary password for ${result.email}: ${result.password}\n`)
        code = ExitCode.Success
      }
      catch (error) {
        log.error(`staff:provision failed: ${error instanceof Error ? error.message : String(error)}`)
      }
      await log.flush()
      process.exit(code)
    })
}
