/** Published E2E helpers, shared by local runs and fresh CI checkouts. */
// Import the specific drivers without initializing Besting's optional test runner.
import type { Browser, BrowserOptions } from 'besting'
import { browser } from 'besting/browser'

export { browse, browser, findChrome } from 'besting/browser'
export { craft } from 'besting/craft'
export { stacks } from 'besting/stacks'
export { stx } from 'besting/stx'
export type {
  Browser,
  BrowserOptions,
  CompiledStxScreen,
  CraftAgentSession,
  CraftApp,
  CraftAppSnapshot,
  CraftNodeSnapshot,
  Page,
  StacksApp,
} from 'besting'

/**
 * A launched browser. besting stops waiting for one after 15 seconds, which
 * the first start on a busy CI runner can exceed, so a start that was only
 * slow is tried once more. Every other failure is reported as it is.
 */
export async function launchedBrowser(options: Partial<BrowserOptions> = {}): Promise<Browser> {
  for (let attempt = 1; ; attempt++) {
    const session = browser({ headless: true, ...options })
    try {
      await session.launch()
      return session
    }
    catch (error) {
      await session.close()
      if (attempt === 2 || !(error instanceof Error && error.message.startsWith('Timed out waiting for browser DevTools')))
        throw error
    }
  }
}
