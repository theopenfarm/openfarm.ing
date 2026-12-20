import type { CLI } from '@stacksjs/types'
import process from 'node:process'
import { log } from '@stacksjs/cli'
import { ExitCode } from '@stacksjs/types'
import { precomputeBuiltInRuns } from '../Support/herding/playground'
import { HERDING_RUNS_DIR_ENV, precomputedRunsDir } from '../Support/herding/precomputed-runs'

/**
 * `buddy herding:precompute`, simulate the playground's built-in scenarios
 * into files the server reads instead of simulating on a visitor's request.
 *
 * The deploy runs it before the service starts (config/cloud.ts preStart),
 * in its own process, so the arithmetic and the memory it takes are spent
 * there rather than on the event loop of the running site. The directory is
 * the one the service is told about through `OPENFARM_HERDING_RUNS_DIR`, and
 * it lives inside the release, so every run on disk was computed by the code
 * reading it. See app/Support/herding/precomputed-runs.ts.
 */
export default function (cli: CLI) {
  cli
    .command('herding:precompute', 'Simulate the herding playground\'s built-in scenarios for the server to read')
    .option('--dir <dir>', `Where to write the runs (default: $${HERDING_RUNS_DIR_ENV})`)
    .action(async (options?: { dir?: string }) => {
      const dir = options?.dir ? precomputedRunsDir({ [HERDING_RUNS_DIR_ENV]: options.dir }) : precomputedRunsDir()
      if (!dir) {
        log.error(`herding:precompute needs --dir or ${HERDING_RUNS_DIR_ENV}.`)
        await log.flush()
        process.exit(ExitCode.InvalidArgument)
      }

      try {
        let bytes = 0
        const count = precomputeBuiltInRuns(dir!, (slug, size, ms) => {
          bytes += size
          log.info(`${slug}: ${(size / 1024).toFixed(0)} KB in ${ms.toFixed(0)} ms`)
        })
        log.success(`Stored ${count} herding runs (${(bytes / 1024 / 1024).toFixed(1)} MB) in ${dir}.`)
      }
      catch (error) {
        log.error(`herding:precompute failed: ${error instanceof Error ? error.message : String(error)}`)
        await log.flush()
        process.exit(ExitCode.FatalError)
      }

      await log.flush()
      process.exit(ExitCode.Success)
    })
}
