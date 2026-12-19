/**
 * Off-Grid Solar & LiFePO4 Edge Dock Energy Autonomy Forecaster.
 *
 * Models 48-hour dock battery state-of-charge across solar irradiance, ambient
 * battery-heating load, always-on security/LTE draw, and scheduled drone
 * recharges. Automatically throttles non-critical scouting flights when reserve
 * drops below 24 hours to guarantee uninterrupted night-watch security.
 */

export interface DockEnergyInput {
  dockName: string
  batteryCapacityWh: number
  currentSocPercent: number
  solarArrayWattsPeak: number
  expectedSunHoursNext48h: number
  baseLoadWatts: number
  ambientTempC: number
  plannedDroneCharges48h: number
  energyPerDroneChargeWh?: number
}

export interface DockEnergyForecast {
  dockName: string
  status: 'healthy' | 'conserve_scouting' | 'critical_security_only'
  startingWh: number
  expectedSolarYieldWh: number
  expectedTotalLoadWh: number
  projected48hSocPercent: number
  autonomyHoursRemaining: number
  solarAssistedEnduranceHours: number
  throttleNonCriticalFlights: boolean
  advisory: string
}

export function forecastDockEnergyAutonomy(input: DockEnergyInput): DockEnergyForecast {
  const perChargeWh = input.energyPerDroneChargeWh ?? 380
  const inputsValid = Number.isFinite(input.batteryCapacityWh) && input.batteryCapacityWh > 0
    && Number.isFinite(input.currentSocPercent) && input.currentSocPercent >= 0 && input.currentSocPercent <= 100
    && Number.isFinite(input.solarArrayWattsPeak) && input.solarArrayWattsPeak >= 0
    && Number.isFinite(input.expectedSunHoursNext48h) && input.expectedSunHoursNext48h >= 0 && input.expectedSunHoursNext48h <= 48
    && Number.isFinite(input.baseLoadWatts) && input.baseLoadWatts >= 0
    && Number.isFinite(input.ambientTempC) && input.ambientTempC >= -60 && input.ambientTempC <= 75
    && Number.isFinite(input.plannedDroneCharges48h) && input.plannedDroneCharges48h >= 0
    && Number.isFinite(perChargeWh) && perChargeWh > 0

  if (!inputsValid) {
    return {
      dockName: String(input.dockName ?? 'Edge Dock'),
      status: 'critical_security_only',
      startingWh: 0,
      expectedSolarYieldWh: 0,
      expectedTotalLoadWh: 0,
      projected48hSocPercent: 0,
      autonomyHoursRemaining: 0,
      solarAssistedEnduranceHours: 0,
      throttleNonCriticalFlights: true,
      advisory: 'Non-finite or out-of-range BMS/solar telemetry: fail-closed to critical_security_only and throttle non-critical flights.',
    }
  }

  const capWh = input.batteryCapacityWh
  const soc = Math.max(0, Math.min(100, input.currentSocPercent))
  const startingWh = Math.round((capWh * soc) / 100)

  // Conservative 72% real-world MPPT + panel derating factor.
  const expectedSolarYieldWh = Math.round(input.solarArrayWattsPeak * input.expectedSunHoursNext48h * 0.72)

  // Battery heater activates below 5 C to prevent LiFePO4 cold-charging damage.
  const heaterWatts = input.ambientTempC < 0 ? 45 : input.ambientTempC < 5 ? 20 : 0
  const continuousLoadWh = Math.round((Math.max(5, input.baseLoadWatts) + heaterWatts) * 48)
  const droneChargeWh = Math.round(input.plannedDroneCharges48h * perChargeWh)
  const expectedTotalLoadWh = continuousLoadWh + droneChargeWh

  const net48hWh = Math.max(0, Math.min(capWh, startingWh + expectedSolarYieldWh - expectedTotalLoadWh))
  const projected48hSocPercent = Math.round((net48hWh / capWh) * 100)

  const avgHourlyDrawW = Math.max(5, expectedTotalLoadWh / 48)
  // Immediate dark-autonomy strictly from currently stored charge (never credit future solar to 0% SoC).
  const autonomyHoursRemaining = Math.round((startingWh / avgHourlyDrawW) * 10) / 10
  const solarAssistedEnduranceHours = Math.round(((startingWh + expectedSolarYieldWh) / avgHourlyDrawW) * 10) / 10

  let status: DockEnergyForecast['status'] = 'healthy'
  let throttleNonCriticalFlights = false
  let advisory = `Dock energy healthy (${projected48hSocPercent}% projected 48h SoC, ${autonomyHoursRemaining} h dark autonomy, ${solarAssistedEnduranceHours} h solar-assisted).`

  if (projected48hSocPercent < 20 || autonomyHoursRemaining < 18) {
    status = 'critical_security_only'
    throttleNonCriticalFlights = true
    advisory = `Critical off-grid reserve (${projected48hSocPercent}% 48h SoC, ${autonomyHoursRemaining} h dark autonomy): suspend all scouting flights and reserve remaining LiFePO4 charge strictly for perimeter security and UPS comms.`
  }
  else if (projected48hSocPercent < 40 || autonomyHoursRemaining < 30) {
    status = 'conserve_scouting'
    throttleNonCriticalFlights = true
    advisory = `Low solar forecast (${projected48hSocPercent}% 48h SoC, ${autonomyHoursRemaining} h dark autonomy): throttle non-critical daytime scouting flights to preserve 24h+ night-watch power.`
  }

  return {
    dockName: String(input.dockName ?? 'Edge Dock').trim().slice(0, 120),
    status,
    startingWh,
    expectedSolarYieldWh,
    expectedTotalLoadWh,
    projected48hSocPercent,
    autonomyHoursRemaining,
    solarAssistedEnduranceHours,
    throttleNonCriticalFlights,
    advisory,
  }
}
