import type { CLI } from '@stacksjs/types'
import process from 'node:process'
import { log } from '@stacksjs/cli'
import { ExitCode } from '@stacksjs/types'
import { addLivestockHolding, addSampleRecordings, layOutDemonstrationFields } from '../Support/demo-holdings'
import { tidyDemonstrationRecords } from '../Support/demo-records'

export default function (cli: CLI) {
  cli
    .command('demo:fill', 'Add the livestock demonstration holding, and sample recordings for the demonstration flights')
    .example('buddy demo:fill')
    .action(async () => {
      try {
        const holding = await addLivestockHolding()
        const moved = await layOutDemonstrationFields()
        const tidied = await tidyDemonstrationRecords()
        const recordings = await addSampleRecordings()
        log.success(`Demonstration holdings: ${holding ? 'livestock holding added' : 'livestock holding already there'}, ${moved} field(s) laid out, ${tidied} record(s) put in order, ${recordings} sample recording(s) added`)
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
