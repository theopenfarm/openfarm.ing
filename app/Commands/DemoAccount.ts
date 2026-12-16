import type { CLI } from '@stacksjs/types'
import process from 'node:process'
import { log } from '@stacksjs/cli'
import { transaction } from '@stacksjs/orm'
import { ExitCode } from '@stacksjs/types'
import Farm from '../Models/Farm'

/**
 * `buddy demo:account` — give the demo login a farm to look at.
 *
 * The seeded holdings come out of `buddy seed`, which fills them from the
 * per-attribute factories. What it deliberately does not do is decide who
 * owns them: `Farm.user_id` seeds as null, because a seeder that points a
 * holding at a random existing account would, on a real database, hand a
 * farmer somebody else's invented fields.
 *
 * So ownership is assigned here, on purpose and by name. The demonstration
 * farm published by `catalog:sync` is left alone: it has no owner so that it
 * shows up on no dashboard, and it is the worked example behind the public
 * field report.
 *
 * The usual sequence on a fresh machine:
 *
 *   buddy migrate
 *   buddy seed
 *   buddy catalog:sync
 *   buddy user:add demo@openfarm.ing --password '…'
 *   buddy demo:account demo@openfarm.ing
 */

/** The published demonstration farm, which must stay unowned. */
const DEMO_FARM_SLUG = 'hofgut-lindenbach'

export default function (cli: CLI) {
  cli
    .command('demo:account [email]', 'Attach the seeded holdings to the demo login')
    .option('--all', 'Attach every unowned seeded farm, not just the busiest', { default: false })
    .option('--detach', 'Hand the holdings back and leave the account with nothing', { default: false })
    .example('buddy demo:account demo@openfarm.ing')
    .example('buddy demo:account demo@openfarm.ing --all')
    .action(async (email?: string, options?: { all?: boolean, detach?: boolean }) => {
      const address = String(email || 'demo@openfarm.ing').trim().toLowerCase()

      // The framework's User model: this app does not override it, so it
      // comes from the ORM package rather than from app/Models.
      const { User } = await import('@stacksjs/orm') as any

      const account = await User.where('email', address).first()

      if (!account?.id) {
        log.error(`No account for ${address}. Create it first: buddy user:add ${address} --password '…'`)
        await log.flush()
        process.exit(ExitCode.FatalError)
      }

      const userId = Number(account.id)

      if (options?.detach) {
        const released = await transaction(async () => {
          const held = await Farm.where('user_id', userId).get() as any[]
          for (const farm of held)
            await Farm.where('id', Number(farm.id)).update({ user_id: null } as any)
          return held.length
        })
        log.success(`${address} now holds nothing (${released} released)`)
        await log.flush()
        process.exit(ExitCode.Success)
      }

      const { default: Mission } = await import('../Models/Mission')
      const result = await transaction(async () => {
        const held = await Farm.where('user_id', userId).get() as any[]
        for (const farm of held)
          await Farm.where('id', Number(farm.id)).update({ user_id: null } as any)

        const farms = await Farm.whereNull('user_id').orderBy('id').get() as any[]
        const candidates = farms.filter((farm: any) => String(farm.slug) !== DEMO_FARM_SLUG)

        if (candidates.length === 0)
          return null

        const candidateIds = candidates.map((farm: any) => Number(farm.id))
        const flights = await Mission.whereIn('farm_id', candidateIds).get() as any[]
        const flightsByFarm = new Map<number, number>()
        for (const flight of flights) {
          const id = Number((flight as any).farm_id)
          flightsByFarm.set(id, (flightsByFarm.get(id) ?? 0) + 1)
        }

        const ranked = [...candidates].sort((a: any, b: any) =>
          (flightsByFarm.get(Number(b.id)) ?? 0) - (flightsByFarm.get(Number(a.id)) ?? 0),
        )

        const chosen = options?.all ? ranked : ranked.slice(0, 1)
        for (const farm of chosen)
          await Farm.where('id', Number((farm as any).id)).update({ user_id: userId } as any)

        return { chosen, flightsByFarm }
      })

      if (!result) {
        log.error('No unowned seeded farms to attach. Run `buddy seed` first.')
        await log.flush()
        process.exit(ExitCode.FatalError)
      }

      for (const farm of result.chosen)
        log.success(`${address} now holds ${(farm as any).name} (${result.flightsByFarm.get(Number((farm as any).id)) ?? 0} flights)`)

      await log.flush()
      process.exit(ExitCode.Success)
    })
}
