import { recordHoldingAudit } from './holding-audit'

/**
 * Opt-In Deterministic Cyber-Physical Chaos Readiness Drill Harness.
 *
 * Never mutates live hardware or production traffic; evaluates deterministic
 * failover posture for four critical farm cyber-physical fault scenarios.
 */

export const CHAOS_DRILL_SCENARIOS = ['gnss_spoof_spike', 'c2_latency_800ms', 'weather_api_503', 'ups_brownout'] as const

export type ChaosDrillScenario = typeof CHAOS_DRILL_SCENARIOS[number]

export interface ChaosDrillInput {
  farmId: number
  scenario: ChaosDrillScenario
  optInConfirmed: boolean
  actor?: string
  hasSecondaryImu?: boolean
  hasHeartbeatDeadMan?: boolean
  hasLocalFailSafeCache?: boolean
  upsRuntimeMinutes?: number
}

export interface ChaosDrillResult {
  executed: boolean
  scenario: ChaosDrillScenario
  /** `not_assessed` when what the holding would fall back on was not given. */
  status: 'passed' | 'degraded' | 'blocked' | 'not_assessed'
  injectedFault: string
  failoverAction: string
  recoverySeconds: number | null
  recommendations: string[]
}

export function runCyberPhysicalChaosDrill(input: ChaosDrillInput): ChaosDrillResult {
  if (!input.optInConfirmed) {
    return {
      executed: false,
      scenario: input.scenario,
      status: 'blocked',
      injectedFault: 'none',
      failoverAction: 'Drill aborted because optInConfirmed was not explicitly set to true.',
      recoverySeconds: null,
      recommendations: ['Confirm optInConfirmed=true to execute scheduled chaos readiness drills.'],
    }
  }

  const recommendations: string[] = []
  let status: 'passed' | 'degraded' | 'not_assessed' = 'passed'
  let injectedFault = ''
  let failoverAction = ''
  let recoverySeconds: number | null = null
  const notAssessed = (missing: string, question: string): void => {
    status = 'not_assessed'
    failoverAction = `Not assessed: ${question}`
    recommendations.push(`Check it on the holding and run the drill again with ${missing}.`)
  }

  switch (input.scenario) {
    case 'gnss_spoof_spike': {
      injectedFault = 'Synthetic +180 m GNSS position jump and CN0 carrier-to-noise anomaly'
      if (input.hasSecondaryImu === undefined) {
        notAssessed('hasSecondaryImu', 'whether the rover carries a secondary IMU is not known.')
      }
      else if (input.hasSecondaryImu) {
        failoverAction = 'Switched rover navigation to IMU dead-reckoning and engaged controlled geofence halt.'
        recoverySeconds = 1.5
      }
      else {
        status = 'degraded'
        failoverAction = 'No secondary IMU reported; forced immediate emergency e-stop brake.'
        recoverySeconds = 4.0
        recommendations.push('Install dual-band RTK + IMU cross-check sensor fusion for spoof-resilient navigation.')
      }
      break
    }
    case 'c2_latency_800ms': {
      injectedFault = '800 ms synthetic uplink jitter on field C2 control plane'
      if (input.hasHeartbeatDeadMan === undefined) {
        notAssessed('hasHeartbeatDeadMan', 'whether the machine stops by itself when its control link goes quiet is not known.')
      }
      else if (input.hasHeartbeatDeadMan) {
        failoverAction = 'Reduced teleoperation speed ceiling to 2 km/h and activated local heartbeat dead-man timer.'
        recoverySeconds = 3.0
        recommendations.push('Verify LoRaWAN or secondary LTE failover link stays under 250 ms p95.')
      }
      else {
        status = 'degraded'
        failoverAction = 'No local heartbeat dead-man timer reported; teleoperation would have to be suspended by hand.'
        recommendations.push('Fit a dead-man timer that stops the machine when its control link goes quiet.')
      }
      break
    }
    case 'weather_api_503': {
      injectedFault = 'HTTP 503 upstream failure on regional meteorological feed'
      if (input.hasLocalFailSafeCache === undefined) {
        notAssessed('hasLocalFailSafeCache', 'whether the holding has its own weather readings to fall back on is not known.')
      }
      else if (input.hasLocalFailSafeCache) {
        failoverAction = 'Fell back to on-farm Davis/SDI-12 anemometer and cached evapotranspiration baseline.'
        recoverySeconds = 0.8
      }
      else {
        status = 'degraded'
        failoverAction = 'Suspended automated boom spraying until local wind speed is verified.'
        recoverySeconds = 12.0
        recommendations.push('Enable local on-farm weather station fallback cache before spray season.')
      }
      break
    }
    case 'ups_brownout': {
      injectedFault = 'Mains utility drop to 0 V on barn telemetry gateway and energizer feeder'
      const runtime = input.upsRuntimeMinutes
      if (runtime === undefined || !(runtime >= 0)) {
        notAssessed('upsRuntimeMinutes', 'how long the gateway UPS lasts is not known.')
      }
      else if (runtime >= 30) {
        failoverAction = `Gateway transferred cleanly to LiFePO4 UPS (${runtime} min autonomy) and shed non-critical cameras.`
        recoverySeconds = 0.2
      }
      else {
        status = 'degraded'
        failoverAction = `UPS autonomy (${runtime} min) below 30 min floor; triggered urgent generator alert.`
        recoverySeconds = 8.0
        recommendations.push('Upgrade barn gateway UPS battery bank to at least 60 minutes runtime.')
      }
      break
    }
    default: {
      return {
        executed: false,
        scenario: input.scenario,
        status: 'blocked',
        injectedFault: 'none',
        failoverAction: `Unknown chaos drill scenario "${String(input.scenario)}" rejected fail-closed.`,
        recoverySeconds: null,
        recommendations: ['Select a supported scenario: gnss_spoof_spike, c2_latency_800ms, weather_api_503, or ups_brownout.'],
      }
    }
  }

  recordHoldingAudit(input.farmId, {
    actor: input.actor ?? 'ops-drill',
    action: 'security.chaos_drill.run',
    target: input.scenario,
    outcome: status === 'passed' ? 'allow' : 'warn',
    metadata: { status, recoverySeconds },
  })

  return {
    executed: true,
    scenario: input.scenario,
    status,
    injectedFault,
    failoverAction,
    recoverySeconds,
    recommendations,
  }
}
