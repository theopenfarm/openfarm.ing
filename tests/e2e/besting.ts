/** Published E2E helpers, shared by local runs and fresh CI checkouts. */
// Import the specific drivers without initializing Besting's optional test runner.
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
