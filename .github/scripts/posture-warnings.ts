/**
 * bun .github/scripts/posture-warnings.ts [env-file]
 *
 * What production runs without, as warnings on the deploy. The server prints
 * the same list when it starts, where nobody looks. This reads only which
 * names .env.production sets: the values are encrypted and stay that way.
 */
import { readFileSync } from 'node:fs'
import process from 'node:process'
import { evaluateOpenFarmProdPosture } from '../../app/Support/security/feature-killswitch'

export function postureWarnings(envFile: string): string[] {
  const env: Record<string, string> = { APP_ENV: 'production' }
  for (const [, name, value] of envFile.matchAll(/^([A-Z][A-Z0-9_]*)=(.*)$/gm)) {
    const bare = value!.trim().replace(/^(["'])(.*)\1$/, '$2')
    if (bare !== '' && name !== 'APP_ENV')
      env[name!] = bare
  }
  // An encrypted key cannot be parsed here, so only a missing one counts.
  return evaluateOpenFarmProdPosture(env).findings
    .filter(finding => finding.severity === 'warning' && !finding.code.startsWith('invalid_'))
    .map(finding => `::warning title=Production setting missing (${finding.code})::${finding.message}`)
}

if (import.meta.main) {
  for (const line of postureWarnings(readFileSync(process.argv[2] ?? '.env.production', 'utf8')))
    console.log(line)
}
