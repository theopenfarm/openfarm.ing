/**
 * Autonomous dock physical tamper, LiPo/LiFePO4 battery thermal-runaway early
 * warning, TPM2 measured boot attestation, mmWave pinch/human exclusion radar,
 * winter icing lockout, and maintenance-key port lockdown.
 */

export interface DockTelemetrySnapshot {
  dockId: string
  cabinetTamperSwitchOpen: boolean
  cabinetShockDetected: boolean
  /** TPM2 / dm-verity measured-boot PCR attestation matches signed release. */
  tpmAttestationValid: boolean
  /** USB mass storage / serial consoles disabled unless active maintenance ticket. */
  physicalPortsLocked: boolean
  activeMaintenanceTicketValid?: boolean
  /** 60 GHz external mmWave radar: closest moving person/animal around dock (m). */
  nearestPresenceM: number
  /** Linear lid actuator current draw ratio vs. healthy baseline (1.0 = normal). */
  lidCurrentRatio: number
  ambientTempC: number
  dewPointC: number
  cabinetHeaterHealthy: boolean
  /** Battery BMS health inside dock. */
  batterySerial: string
  cellVoltageDeltaMv: number
  batteryTempC: number
  batteryTempRiseCPerMin: number
  cabinetVocHydrogenPpm: number
}

export interface DockPreflightVerdict {
  launchPermitted: boolean
  zeroizeLocalCredentials: boolean
  openChargerContactor: boolean
  quarantineBatterySerial: string | null
  fallbackToRover: boolean
  severity: 'nominal' | 'warning' | 'critical'
  reasons: string[]
}

export function evaluateDockPreflight(input: DockTelemetrySnapshot): DockPreflightVerdict {
  const reasons: string[] = []
  let zeroizeLocalCredentials = false
  let openChargerContactor = false
  let quarantineBatterySerial: string | null = null
  let fallbackToRover = false
  let severity: 'nominal' | 'warning' | 'critical' = 'nominal'

  // 1. Physical cabinet tamper & credential zeroization (#13)
  if (input.cabinetTamperSwitchOpen || input.cabinetShockDetected) {
    if (!input.activeMaintenanceTicketValid) {
      zeroizeLocalCredentials = true
      severity = 'critical'
      reasons.push('Unscheduled dock cabinet tamper or shock detected: launch locked and local keys zeroized.')
    }
  }

  // 2. LiPo / LiFePO4 battery thermal-runaway early warning (#14)
  const thermalRunawayRisk = input.batteryTempRiseCPerMin >= 2.0
    || input.batteryTempC >= 55
    || input.cabinetVocHydrogenPpm >= 150
    || Math.abs(input.cellVoltageDeltaMv) >= 180

  if (thermalRunawayRisk) {
    openChargerContactor = true
    quarantineBatterySerial = input.batterySerial
    severity = 'critical'
    reasons.push(
      `Battery thermal-runaway precursor on ${input.batterySerial} (dT/dt ${input.batteryTempRiseCPerMin.toFixed(1)} C/min, temp ${input.batteryTempC} C, delta ${input.cellVoltageDeltaMv} mV, VOC/H2 ${input.cabinetVocHydrogenPpm} ppm): opening charger contactor and quarantining pack.`,
    )
  }

  // 3. TPM2 / dm-verity measured-boot attestation (#15)
  if (!input.tpmAttestationValid) {
    severity = 'critical'
    reasons.push('Dock TPM2 / dm-verity measured-boot attestation failed; refusing mission tokens.')
  }

  // 4. Physical port lockdown (#18)
  if (!input.physicalPortsLocked && !input.activeMaintenanceTicketValid) {
    severity = severity === 'critical' ? 'critical' : 'warning'
    reasons.push('Dock USB/UART maintenance ports unlocked without an active NFC/FIDO2 maintenance ticket.')
  }

  // 5. External 60 GHz mmWave proximity & pinch exclusion (#16)
  if (input.nearestPresenceM < 3.0) {
    severity = severity === 'critical' ? 'critical' : 'warning'
    reasons.push(`Person or animal detected ${input.nearestPresenceM.toFixed(1)} m from dock (< 3.0 m exclusion radar); holding lid actuation and prop arming.`)
  }

  // 6. Winter icing & lid actuator current-draw lockout (#17)
  const icingConditions = input.ambientTempC <= 1.0 && Math.abs(input.ambientTempC - input.dewPointC) <= 2.0 && !input.cabinetHeaterHealthy
  if (icingConditions || input.lidCurrentRatio >= 1.45) {
    fallbackToRover = true
    severity = severity === 'critical' ? 'critical' : 'warning'
    reasons.push(
      icingConditions
        ? `Freezing condensation/icing lockout (${input.ambientTempC} C, dewpoint ${input.dewPointC} C, heater fault); deferring aerial launch to OFR-1 rover.`
        : `Dock lid actuator drawing ${Math.round(input.lidCurrentRatio * 100)}% of baseline current (binding/ice); locking lid and deferring to OFR-1 rover.`,
    )
  }

  const launchPermitted = reasons.length === 0
  return {
    launchPermitted,
    zeroizeLocalCredentials,
    openChargerContactor,
    quarantineBatterySerial,
    fallbackToRover,
    severity,
    reasons,
  }
}
