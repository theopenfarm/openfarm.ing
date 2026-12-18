import { recordHoldingAudit } from './holding-audit'

/**
 * Opt-In Deterministic Cyber-Physical Chaos Readiness Drill Harness.
 *
 * Never mutates live hardware or production traffic; evaluates deterministic
 * failover posture for four critical farm cyber-physical fault scenarios.
 */

export type ChaosDrillScenario = 'gnss_spoof_spike' | 'c2_latency_800ms' | 'weather_api_503' | 'ups_brownout'

export interface ChaosDrillInput {
  farmId: number
  scenario: ChaosDrillScenario
  optInConfirmed: boolean
  actor?: string
  hasSecondaryImu?: boolean
  hasLocalFailSafeCache?: boolean
  upsRuntimeMinutes?: number
}

export interface ChaosDrillResult {
  executed: boolean
  scenario: ChaosDrillScenario
  status: 'passed' | 'degraded' | 'blocked'
  injectedFault: string
  failoverAction: string
  recoverySeconds: number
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
      recoverySeconds: 0,
      recommendations: ['Confirm optInConfirmed=true to execute scheduled chaos readiness drills.'],
    }
  }

  const recommendations: string[] = []
  let status: 'passed' | 'degraded' = 'passed'
  let injectedFault = ''
  let failoverAction = ''
  let recoverySeconds = 2

  switch (input.scenario) {
    case 'gnss_spoof_spike': {
      injectedFault = 'Synthetic +180 m GNSS position jump and CN0 carrier-to-noise anomaly'
      if (input.hasSecondaryImu ?? true) {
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
      failoverAction = 'Reduced teleoperation speed ceiling to 2 km/h and activated local heartbeat dead-man timer.'
      recoverySeconds = 3.0
      recommendations.push('Verify LoRaWAN or secondary LTE failover link stays under 250 ms p95.')
      break
    }
    case 'weather_api_503': {
      injectedFault = 'HTTP 503 upstream failure on regional meteorological feed'
      if (input.hasLocalFailSafeCache ?? true) {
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
      const rawRuntime = input.upsRuntimeMinutes ?? 45
      const runtime = Number.isFinite(rawRuntime) && rawRuntime >= 0 ? rawRuntime : 0
      if (runtime >= 30) {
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
        recoverySeconds: 0,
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
