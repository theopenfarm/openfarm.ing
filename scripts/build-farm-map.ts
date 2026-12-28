import { createHash } from 'node:crypto'
import { join } from 'node:path'
import process from 'node:process'

/**
 * Builds the map that moves (`resources/maps/farm-map.ts` with ts-maps) into
 * `public/farm-map.js` and `public/farm-map.css`. Run it after a change to the
 * map or a new ts-maps: `bun run build:farm-map`. A test compares the first
 * line of the built file with `farmMapSource()`, so a stale one is not shipped.
 */
const ROOT = join(import.meta.dir, '..')
const SOURCES = ['resources/maps/farm-map.ts', 'resources/maps/farm-map.css', 'app/Support/farms/map-style.ts', 'node_modules/ts-maps/package.json']

/** Names what a build was made from. */
export async function farmMapSource(): Promise<string> {
  const hash = createHash('sha256')
  for (const file of SOURCES)
    hash.update(file).update(file.endsWith('package.json') ? String((await Bun.file(join(ROOT, file)).json()).version) : await Bun.file(join(ROOT, file)).text())
  return hash.digest('hex').slice(0, 16)
}

export async function buildFarmMap(): Promise<{ script: string, styles: string }> {
  const built = await Bun.build({ entrypoints: [join(ROOT, SOURCES[0]!)], target: 'browser', format: 'esm', minify: true })
  if (!built.success)
    throw new AggregateError(built.logs, 'The farm map did not build.')
  const mark = `/*! farm-map ${await farmMapSource()} */\n`
  const styles = [await Bun.file(join(ROOT, 'node_modules/ts-maps/src/core-map/ts-maps.css')).text(), await Bun.file(join(ROOT, SOURCES[1]!)).text()].join('\n')
  return { script: mark + await built.outputs[0]!.text(), styles: mark + styles.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\n\s*\n+/g, '\n') }
}

if (import.meta.main) {
  const { script, styles } = await buildFarmMap()
  await Bun.write(join(ROOT, 'public/farm-map.js'), script)
  await Bun.write(join(ROOT, 'public/farm-map.css'), styles)
  process.stdout.write(`farm-map.js ${Math.round(script.length / 1024)} KB, farm-map.css ${Math.round(styles.length / 1024)} KB\n`)
}
