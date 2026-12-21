import { expect, test } from 'bun:test'
import { runProjectProcess } from '../support/processes'

test('a cold native boot loads the complete function barrel and usable app functions', async () => {
  const script = `
// Queue workers can evaluate app helpers before the server installs stx globals.
delete globalThis.state
const { railEdges } = await import('./resources/functions/use-case-rail.ts')
const before = railEdges(null)
await (await import('@stacksjs/server')).injectGlobalAutoImports()
const { handleEvents } = await import('./app/Listener.ts')
const registered = await handleEvents()
if (registered < 1 || await handleEvents() !== registered)
  throw new Error('Application listeners did not share the native boot registry')
for (const name of ['railEdges', 'copyText', 'describeLiveEvent', 'useBillable']) {
  if (typeof globalThis[name] !== 'function')
    throw new Error('The complete application function barrel was not injected: ' + name + ' is missing')
}
const after = globalThis.railEdges(null)
await (await import('@stacksjs/logging')).log.flush()
console.log('native-functions:' + JSON.stringify({ before, after }))
process.exit(0)
`
  const result = await runProjectProcess('cold native function boot', ['--eval', script], {
    env: { ...process.env, NODE_ENV: 'test', APP_ENV: 'test' },
    timeoutMs: 15_000,
  })
  const edges = '{"atStart":true,"atEnd":true}'
  expect(result.stdout).toContain(`native-functions:{"before":${edges},"after":${edges}}`)
  expect(result.stdout + result.stderr).not.toContain('functions.ts failed to load')
}, 20_000)
