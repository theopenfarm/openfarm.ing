import type { CLI } from '@stacksjs/types'
import process from 'node:process'
import { log } from '@stacksjs/cli'
import { ExitCode } from '@stacksjs/types'
import { addListing, listOwnerlessHoldings } from '../Support/farms/community'

/**
 * `buddy farms:directory`, bring farms into the public directory in one go.
 *
 * Every listing waits on the community page (`/dashboard/community`) until
 * staff put it online, exactly like one a visitor suggested.
 */
export default function (cli: CLI) {
  cli
    .command('farms:directory', 'Bring farms into the public directory, for staff to check before they are shown')
    .option('--import <file>', 'A JSON list of farms: name, region, town and source_url, and optionally website, email, phone, street, postal_code, products, about')
    .option('--holdings', 'List the holdings nobody owns, so that whoever runs one can claim it', { default: false })
    .option('--dry-run', 'Say what would be listed and change nothing', { default: false })
    .example('buddy farms:directory --import farms.json --dry-run')
    .example('buddy farms:directory --holdings')
    .action(async (options?: { import?: string, holdings?: boolean, dryRun?: boolean }) => {
      const finish = async (code: number) => {
        await log.flush()
        process.exit(code)
      }
      if (!options?.import && !options?.holdings) {
        log.error('Say what to list: --import <file> or --holdings.')
        return finish(ExitCode.FatalError)
      }
      try {
        const dryRun = Boolean(options.dryRun)
        if (options.holdings) {
          const names = await listOwnerlessHoldings({ dryRun })
          log.success(`${names.length} ownerless holding(s) ${dryRun ? 'would wait' : 'now wait'} for a check${names.length > 0 ? `: ${names.join(', ')}` : ''}`)
        }
        if (options.import) {
          const entries = await Bun.file(options.import).json() as unknown
          if (!Array.isArray(entries) || entries.some(entry => typeof entry !== 'object' || entry === null))
            throw new Error('The file has to hold a list of farms.')
          let listed = 0
          for (const [index, entry] of (entries as Record<string, unknown>[]).entries()) {
            const outcome = await addListing(null, key => entry[key], { dryRun })
            if (outcome.ok)
              listed++
            else
              log.warn(`Farm ${index + 1} (${String(entry.name ?? 'no name')}) was left out: ${outcome.reason}`)
          }
          log.success(`${listed} of ${entries.length} farm(s) ${dryRun ? 'would wait' : 'now wait'} for a check on the community page`)
        }
        return finish(ExitCode.Success)
      }
      catch (error) {
        log.error(`farms:directory failed: ${error instanceof Error ? error.message : String(error)}`)
        return finish(ExitCode.FatalError)
      }
    })
}
