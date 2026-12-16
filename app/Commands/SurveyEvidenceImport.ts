import { defineCommand } from '@stacksjs/cli'
import { printAsync, printErrorAsync } from '@stacksjs/cli/output'
import { holdingId } from '../Support/farmer-ownership'
import { importSurveyEvidence } from '../Support/drone/survey-evidence'

export default defineCommand({
  name: 'surveys:import <principal> <directory> <attemptSha256>',
  description: 'Retain a verified synthetic survey privately for an existing grower and field',
  async handle(_options, principal, directory, attemptSha256) {
    const controller = new AbortController()
    const onSignal = () => controller.abort()
    process.once('SIGINT', onSignal)
    process.once('SIGTERM', onSignal)
    try {
      const id = holdingId(principal)
      if (!id)
        throw new Error('survey-evidence-unavailable')
      const result = await importSurveyEvidence(id, directory, attemptSha256, controller.signal)
      await printAsync(JSON.stringify(result))
    }
    catch (error) {
      process.exitCode = 1
      const detail = error instanceof Error && error.message && error.message !== 'survey-evidence-unavailable'
        ? ` (${error.message})`
        : ''
      try { await printErrorAsync(`Survey evidence unavailable: scope, retained files or worker verification failed${detail}`) }
      catch { /* Failure still exits 1 after a broken diagnostic pipe. */ }
    }
    finally {
      process.off('SIGINT', onSignal)
      process.off('SIGTERM', onSignal)
    }
  },
})
