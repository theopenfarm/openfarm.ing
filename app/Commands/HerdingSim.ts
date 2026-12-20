import type { CLI } from '@stacksjs/types'
import type { LivestockSpecies, PressureProfile } from '../Support/herding/envelope'
import type { AnimalFormation, World } from '../Support/herding/sim'
import process from 'node:process'
import { ExitCode } from '@stacksjs/types'
import { verifyAcrossSeeds } from '../Support/herding/monte-carlo'
import { scenario, scenarios } from '../Support/herding/scenarios'
import { RANDOM_FORMATIONS, runWithReport, worldEnvelope } from '../Support/herding/sim'

/**
 * `buddy herding:sim`
 *
 * Runs the herding controller against the modelled paddocks and prints what it
 * did, without a browser, a database or an aircraft. Supports live parameter
 * overrides (`--head`, `--profile`, `--species`, `--wind`, `--slope`,
 * `--skittish`, `--fleet`, `--seed`), narrative black-box timelines
 * (`--timeline`), compliance/health certificates (`--report`), and multi-seed
 * Monte Carlo sweeps (`--fuzz <n>`).
 */

interface HerdingSimOptions {
  scenario?: string
  ticks?: number
  json?: boolean
  head?: number
  profile?: string
  species?: string
  wind?: number
  slope?: number
  skittish?: number
  fleet?: boolean
  seed?: number
  formation?: string
  timeline?: boolean
  report?: boolean
  fuzz?: number
}

function pad(value: string | number, width: number): string {
  return String(value).padStart(width)
}

function applyOverrides(world: World, options: HerdingSimOptions): World {
  const next: World = { ...world }
  if (options.head != null && Number.isFinite(Number(options.head)) && Number(options.head) > 0)
    next.head = Math.floor(Number(options.head))
  if (options.profile && ['calm', 'standard', 'shy'].includes(options.profile))
    next.profile = options.profile as PressureProfile
  if (options.species && ['cattle', 'sheep', 'goats', 'horses'].includes(options.species))
    next.species = options.species as LivestockSpecies
  if (options.wind != null && Number.isFinite(Number(options.wind)))
    next.windMs = { x: Number(options.wind), y: 0 }
  if (options.slope != null && Number.isFinite(Number(options.slope)))
    next.terrainSlopeDeg = Number(options.slope)
  if (options.skittish != null && Number.isFinite(Number(options.skittish)))
    next.skittish = Math.min(1, Math.max(0, Number(options.skittish)))
  if (options.fleet)
    next.fleet = true
  if (options.seed != null && Number.isFinite(Number(options.seed)))
    next.seed = Math.floor(Number(options.seed))
  if (options.formation && (options.formation === 'cluster' || (RANDOM_FORMATIONS as readonly string[]).includes(options.formation)))
    next.formation = options.formation as AnimalFormation
  return next
}

function summaryRow(world: World, maxTicks: number): { line: string, compliant: boolean } {
  const envelope = worldEnvelope(world)
  const { outcome, report } = runWithReport(world, maxTicks)

  const line = [
    world.slug.padEnd(19),
    pad(`${report.stockmanshipScore}`, 5),
    outcome.status.padEnd(8),
    pad(`${(outcome.driveMinutes).toFixed(1)}m`, 6),
    pad(`${outcome.arrived}/${world.head}`, 8),
    pad(outcome.stragglers, 5),
    pad(outcome.peakMobSpeedMs.toFixed(2), 6),
    pad(`${envelope.maxMobSpeedMs}`, 6),
    pad(`${outcome.closestApproachM.toFixed(0)}m`, 7),
    pad(`${outcome.peakAltitudeM.toFixed(0)}m`, 5),
    pad(`${outcome.peakReceivedSplDb.toFixed(0)}dB`, 6),
    pad(`${outcome.peakDroneSpeedMs.toFixed(1)}`, 6),
    pad(outcome.easeOffs, 5),
    `  ${outcome.abortKind}`,
  ].join(' ')
  return { line, compliant: report.tierSchGCompliant }
}

const HEAD = [
  'scenario'.padEnd(19),
  pad('score', 5),
  'result'.padEnd(8),
  pad('time', 6),
  pad('arrived', 8),
  pad('left', 5),
  pad('peak', 6),
  pad('limit', 6),
  pad('closest', 7),
  pad('high', 5),
  pad('noise', 6),
  pad('drone', 6),
  pad('ease', 5),
  '  stopped by',
].join(' ')

export default function (cli: CLI) {
  cli
    .command('herding:sim', 'Run the drone herding controller against the modelled paddocks')
    .option('--scenario <slug>', 'One scenario by slug. Omit for all of them')
    .option('--ticks <n>', 'Give up after this many ticks', { default: 1800 })
    .option('--head <n>', 'Override mob head count')
    .option('--profile <name>', 'Override pressure profile (calm|standard|shy)')
    .option('--species <name>', 'Override species (cattle|sheep|goats|horses)')
    .option('--wind <ms>', 'Override westerly wind speed in m/s')
    .option('--slope <deg>', 'Override terrain slope in degrees (+uphill, -downhill)')
    .option('--skittish <ratio>', 'Override flighty animal share (0..1)')
    .option('--fleet', 'Enable cooperative two-drone fleet mode', { default: false })
    .option('--seed <n>', 'Override deterministic RNG seed')
    .option('--formation <name>', 'Override spatial formation (cluster|scattered|split_pockets|fence_drift|corner_grazing|wide_band)')
    .option('--timeline', 'Print the black-box narrative timeline for each scenario', { default: false })
    .option('--report', 'Print the TierSchG §3 compliance and health screening report', { default: false })
    .option('--fuzz <n>', 'Run a multi-seed Monte Carlo sweep across N seeds')
    .option('--json', 'Print the raw outcome instead of a table', { default: false })
    .action((options: HerdingSimOptions) => {
      const maxTicks = Number(options.ticks ?? 1800)
      if (!Number.isInteger(maxTicks) || maxTicks < 1 || maxTicks > 50_000) {
        console.error(`Invalid --ticks value: ${String(options.ticks)} (expected integer between 1 and 50000)`)
        process.exit(ExitCode.FatalError)
      }
      const slugs = options.scenario ? [options.scenario] : scenarios.map(world => world.slug)

      const unknown = slugs.filter(slug => !scenario(slug))
      if (unknown.length > 0) {
        console.error(`Unknown scenario: ${unknown.join(', ')}`)
        console.error(`Known: ${scenarios.map(world => world.slug).join(', ')}`)
        process.exit(ExitCode.FatalError)
      }

      const worlds = slugs.map(slug => applyOverrides(scenario(slug)!, options))

      if (options.fuzz != null && Number(options.fuzz) > 0) {
        const trials = Math.min(50, Math.max(1, Math.floor(Number(options.fuzz))))
        const summaries = worlds.map(w => verifyAcrossSeeds(w, { trials, windJitterMs: 1.5, slopeJitterDeg: 2, maxTicks }))
        if (options.json) {
          console.log(JSON.stringify(summaries, null, 2))
        }
        else {
          for (const s of summaries) {
            console.log(
              `${s.scenario.padEnd(20)} trials=${s.trials} arrived=${s.arrivedCount} aborted=${s.abortedCount} avgScore=${s.avgStockmanshipScore} minScore=${s.minStockmanshipScore} roadTrespass=${s.roadTrespasses} standoffBreach=${s.standoffBreaches} noiseBreach=${s.noiseBreaches} obsBreach=${s.obstacleBreaches} worstClose=${s.worstClosestM}m worstSpl=${s.worstPeakSplDb}dB`,
            )
          }
        }
        const hasBreach = summaries.some(s =>
          s.roadTrespasses > 0 || s.standoffBreaches > 0 || s.noiseBreaches > 0 || s.obstacleBreaches > 0,
        )
        process.exit(hasBreach ? ExitCode.FatalError : ExitCode.Success)
      }

      if (options.report || options.timeline) {
        const results = worlds.map(w => runWithReport(w, maxTicks))
        if (options.json) {
          console.log(JSON.stringify(results.map(r => r.report), null, 2))
        }
        else {
          for (const r of results) {
            console.log(`\n=== ${r.report.scenario} (${r.report.status}, compliant=${r.report.tierSchGCompliant}, stockmanship=${r.report.stockmanshipScore}/100) ===`)
            console.log(r.report.summary)
            if (options.report) {
              const b = r.report.scoreBreakdown
              console.log(`  Stockmanship breakdown: completeness=${b.completeness}/25 standoff=${b.standoffMargin}/20 quiet=${b.quietness}/20 calm=${b.calmness}/20 pace=${b.paceSmoothness}/15`)
              for (const check of r.report.checks)
                console.log(`  [${check.compliant ? 'PASS' : 'FAIL'}] ${check.metric}: ${check.measured} (${check.limit})`)
              if (r.report.healthFlags.length > 0) {
                console.log('  Health flags:')
                for (const flag of r.report.healthFlags)
                  console.log(`    - ${flag.note}`)
              }
            }
            if (options.timeline && r.timeline) {
              console.log('  Timeline:')
              for (const line of r.timeline.split('\n'))
                console.log(`    ${line}`)
            }
          }
        }
        const hasNonCompliant = results.some(r => !r.report.tierSchGCompliant)
        process.exit(hasNonCompliant ? ExitCode.FatalError : ExitCode.Success)
      }

      // Every mode exits non-zero when any run breaches the TierSchG welfare
      // checks, so the command can gate a script or a CI step as it stands.
      if (options.json) {
        let allCompliant = true
        const rows = worlds.map((world) => {
          const { outcome, report } = runWithReport(world, maxTicks)
          allCompliant &&= report.tierSchGCompliant
          // eslint-disable-next-line pickier/no-unused-vars
          const { state, ...rest } = outcome
          return { slug: world.slug, head: world.head, profile: world.profile, tierSchGCompliant: report.tierSchGCompliant, ...rest }
        })

        console.log(JSON.stringify(rows, null, 2))
        process.exit(allCompliant ? ExitCode.Success : ExitCode.FatalError)
      }

      console.log('')
      console.log(HEAD)
      console.log('-'.repeat(HEAD.length))

      let allCompliant = true
      for (const world of worlds) {
        const row = summaryRow(world, maxTicks)
        allCompliant &&= row.compliant
        console.log(row.line)
      }

      console.log('')
      console.log('Modelled animals on modelled ground. The controller is the real one.')
      console.log('Every run is deterministic: the same seeds give the same numbers each time.')
      if (!allCompliant)
        console.log('At least one run breached the TierSchG checks: rerun with --report to see which.')
      console.log('')

      process.exit(allCompliant ? ExitCode.Success : ExitCode.FatalError)
    })
}
