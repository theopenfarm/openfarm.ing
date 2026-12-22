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
  /** What one recharge of the drone takes from the dock. */
  energyPerDroneChargeWh: number
}

export interface DockEnergyForecast {
  dockName: string
  /** `not_assessed` when a figure is missing or cannot be read; then no reserve is stated and flights stay throttled. */
  status: 'not_assessed' | 'healthy' | 'conserve_scouting' | 'critical_security_only'
  startingWh: number | null
  expectedSolarYieldWh: number | null
  expectedTotalLoadWh: number | null
  projected48hSocPercent: number | null
  autonomyHoursRemaining: number | null
  solarAssistedEnduranceHours: number | null
  throttleNonCriticalFlights: boolean
  advisory: string
}

export function forecastDockEnergyAutonomy(input: DockEnergyInput): DockEnergyForecast {
  const perChargeWh = input.energyPerDroneChargeWh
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
      status: 'not_assessed',
      startingWh: null,
      expectedSolarYieldWh: null,
      expectedTotalLoadWh: null,
      projected48hSocPercent: null,
      autonomyHoursRemaining: null,
      solarAssistedEnduranceHours: null,
      throttleNonCriticalFlights: true,
      advisory: 'The dock reserve was not assessed: a battery, solar, load or temperature figure is missing or cannot be read. Hold non-critical flights until it is.',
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
  const projectedSoc = (net48hWh / capWh) * 100
  // Shown rounded down: 39.7 % is below the 40 % limit and must not read as 40 %.
  const projected48hSocPercent = Math.floor(projectedSoc)

  const avgHourlyDrawW = Math.max(5, expectedTotalLoadWh / 48)
  // Immediate dark-autonomy strictly from currently stored charge (never credit future solar to 0% SoC).
  const darkHours = startingWh / avgHourlyDrawW
  const autonomyHoursRemaining = Math.floor(darkHours * 10) / 10
  const solarAssistedEnduranceHours = Math.round(((startingWh + expectedSolarYieldWh) / avgHourlyDrawW) * 10) / 10

  let status: DockEnergyForecast['status'] = 'healthy'
  let throttleNonCriticalFlights = false
  let advisory = `Dock energy healthy (${projected48hSocPercent}% projected 48h SoC, ${autonomyHoursRemaining} h dark autonomy, ${solarAssistedEnduranceHours} h solar-assisted).`

  if (projectedSoc < 20 || darkHours < 18) {
    status = 'critical_security_only'
    throttleNonCriticalFlights = true
    advisory = `Critical off-grid reserve (${projected48hSocPercent}% 48h SoC, ${autonomyHoursRemaining} h dark autonomy): suspend all scouting flights and reserve remaining LiFePO4 charge strictly for perimeter security and UPS comms.`
  }
  else if (projectedSoc < 40 || darkHours < 30) {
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
