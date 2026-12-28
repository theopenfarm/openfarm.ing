import type { CLI } from '@stacksjs/types'
import process from 'node:process'
import { log } from '@stacksjs/cli'
import { env } from '@stacksjs/env'
import { ExitCode } from '@stacksjs/types'
import { addArableOrchardHolding, addLivestockHolding, addSampleRecordings, enrichDemonstrationOperations, layOutDemonstrationFields, seedLocalAdminAccounts } from '../Support/demo-holdings'
import { tidyDemonstrationRecords } from '../Support/demo-records'
import { publishSampleFarmPages } from '../Support/farms/samples'
import { grantSupportViewToExistingAdmins } from '../Support/impersonation'

export default function (cli: CLI) {
  cli
    .command('demo:fill', 'Add the livestock and arable/orchard demonstration holdings, operational baselines, and sample recordings')
    .option('--seed-admins', 'Local development only: ensure configured team admins exist with verified email and admin role', { default: false })
    .option('--admin-password <password>', 'Password for newly created local dev admin accounts (requires --seed-admins)', { default: '' })
    .option('--grant-support-view', 'Grant Stacks native super-admin (platform) support-view role to existing verified admin accounts', { default: false })
    .example('buddy demo:fill')
    .example('buddy demo:fill --seed-admins')
    .example('buddy demo:fill --grant-support-view')
    .action(async (options?: { seedAdmins?: boolean, adminPassword?: string, grantSupportView?: boolean }) => {
      try {
        const livestock = await addLivestockHolding()
        const arable = await addArableOrchardHolding()
        const moved = await layOutDemonstrationFields()
        const tidied = await tidyDemonstrationRecords()
        const enriched = await enrichDemonstrationOperations()
        const recordings = await addSampleRecordings()
        const pages = await publishSampleFarmPages()

        let adminSummary = ''
        if (options?.seedAdmins) {
          const appEnv = String(env.APP_ENV || process.env.APP_ENV || '').toLowerCase()
          if (appEnv === 'production' || appEnv === 'prod') {
            log.error('Refusing to run --seed-admins in production.')
            await log.flush()
            process.exit(ExitCode.FatalError)
          }
          const password = String(options.adminPassword || process.env.DEMO_ADMIN_PASSWORD || 'openfarm-admin-dev')
          const seeded = await seedLocalAdminAccounts(password)
          adminSummary = `, ${seeded.admins.length} admin account(s) ready (${seeded.created} created, ${seeded.updated} verified)`
        }

        let supportViewSummary = ''
        if (options?.grantSupportView) {
          const granted = await grantSupportViewToExistingAdmins()
          supportViewSummary = `, support-view granted to ${granted.length} admin(s)`
        }

        log.success(`Demonstration holdings: ${livestock ? 'livestock added' : 'livestock ready'}, ${arable ? 'arable/orchard added' : 'arable/orchard ready'}, ${moved} field(s) laid out, ${tidied} record(s) put in order, ${enriched} operational item(s) enriched, ${recordings} sample recording(s) added, ${pages} sample farm page(s) published${adminSummary}${supportViewSummary}`)
        await log.flush()
        process.exit(ExitCode.Success)
      }
      catch (error) {
        log.error(`demo:fill failed: ${error instanceof Error ? error.message : String(error)}`)
        await log.flush()
        process.exit(ExitCode.FatalError)
      }
    })
}
