import process from 'node:process'
import { evaluateOpenFarmProdPosture } from '../app/Support/security/feature-killswitch'

/**
 * The production posture gate, run as the first release step on the server.
 *
 * Every production process refuses to boot with a missing or short APP_KEY or
 * a missing signing key (`bootOpenFarmRuntime`). Checked only there, a release
 * without them would still run `migrate` and `catalog:sync` against the live
 * database before the new service failed to start. Run from preStart, with
 * the same environment the service gets, it stops the release first.
 */
const posture = evaluateOpenFarmProdPosture(process.env)
for (const finding of posture.findings)
  console.error(`[posture:${finding.severity}] ${finding.code}: ${finding.message}`)

if (!posture.passed)
  process.exit(1)

console.log(JSON.stringify({ oracle: 'production-posture', warnings: posture.findings.length }))
