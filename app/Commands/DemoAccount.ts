import type { CLI } from '@stacksjs/types'
import process from 'node:process'
import { log } from '@stacksjs/cli'
import { env } from '@stacksjs/env'
import { sqliteWriteOptions } from '@stacksjs/database'
import { ExitCode } from '@stacksjs/types'
import Farm from '../Models/Farm'
import { DEMO_FARM } from '../Support/content/demo-field'
import { inTransaction } from '../Support/transaction'

export default function (cli: CLI) {
  cli
    .command('demo:account [email]', 'Attach the seeded holdings to the demo login')
    .option('--all', 'Attach every unowned seeded farm, not just the busiest', { default: false })
    .option('--detach', 'Hand the holdings back and leave the account with nothing', { default: false })
    .option('--force', 'Allow running in production', { default: false })
    .option('--dry-run', 'Say which holdings would move, and move none', { default: false })
    .example('buddy demo:account demo@openfarm.ing')
    .example('buddy demo:account demo@openfarm.ing --all --dry-run')
    .action(async (email?: string, options?: { all?: boolean, detach?: boolean, force?: boolean, dryRun?: boolean }) => {
      try {
        const dryRun = Boolean(options?.dryRun)
        const appEnv = String(env.APP_ENV || process.env.APP_ENV || '').toLowerCase()
        if ((appEnv === 'production' || appEnv === 'prod') && !options?.force) {
          log.error('Refusing to reassign holdings in production without --force.')
          await log.flush()
          process.exit(ExitCode.FatalError)
        }

        const address = String(email || 'demo@openfarm.ing').trim().toLowerCase()
        const { User } = await import('@stacksjs/orm') as any
        const account = await User.where('email', address).first()

        if (!account?.id) {
          log.error(`No account for ${address}. Create it first: buddy user:add ${address} --password '...'`)
          await log.flush()
          process.exit(ExitCode.FatalError)
        }

        const userId = Number(account.id)

        if (options?.detach) {
          const released = await inTransaction(async () => {
            const held = await Farm.where('user_id', userId).get() as any[]
            if (held.length > 0 && !dryRun)
              await Farm.where('user_id', userId).update({ user_id: null } as any)
            return held.length
          }, sqliteWriteOptions())
          log.success(dryRun
            ? `Dry run: ${address} would release ${released} holding(s); nothing changed`
            : `${address} now holds nothing (${released} released)`)
          await log.flush()
          process.exit(ExitCode.Success)
        }

        const { default: Mission } = await import('../Models/Mission')
        const result = await inTransaction(async () => {
          const farms = await Farm.whereNull('user_id').orderBy('id').get() as any[]
          const existingHeld = await Farm.where('user_id', userId).get() as any[]
          const candidatePool = [...farms, ...existingHeld].filter(
            (farm: any) => String(farm.slug) !== DEMO_FARM.slug,
          )

          if (candidatePool.length === 0)
            throw new Error('No unowned seeded farms to attach. Run `buddy seed` first.')

          if (existingHeld.length > 0 && !dryRun)
            await Farm.where('user_id', userId).update({ user_id: null } as any)

          const candidateIds = candidatePool.map((farm: any) => Number(farm.id))
          const flights = await Mission.whereIn('farm_id', candidateIds).get() as any[]
          const flightsByFarm = new Map<number, number>()
          for (const flight of flights) {
            const id = Number((flight as any).farm_id)
            flightsByFarm.set(id, (flightsByFarm.get(id) ?? 0) + 1)
          }

          const ranked = [...candidatePool].sort((a: any, b: any) =>
            (flightsByFarm.get(Number(b.id)) ?? 0) - (flightsByFarm.get(Number(a.id)) ?? 0),
          )

          const chosen = options?.all ? ranked : ranked.slice(0, 1)
          const chosenIds = chosen.map((farm: any) => Number(farm.id))
          if (!dryRun)
            await Farm.whereIn('id', chosenIds).update({ user_id: userId } as any)

          return { chosen, flightsByFarm }
        }, sqliteWriteOptions())

        for (const farm of result.chosen) {
          const flights = result.flightsByFarm.get(Number((farm as any).id)) ?? 0
          log.success(dryRun
            ? `Dry run: ${address} would hold ${(farm as any).name} (${flights} flights)`
            : `${address} now holds ${(farm as any).name} (${flights} flights)`)
        }
        if (dryRun)
          log.info('Dry run: nothing changed.')

        await log.flush()
        process.exit(ExitCode.Success)
      }
      catch (error) {
        log.error(`demo:account failed: ${error instanceof Error ? error.message : String(error)}`)
        await log.flush()
        process.exit(ExitCode.FatalError)
      }
    })
}
