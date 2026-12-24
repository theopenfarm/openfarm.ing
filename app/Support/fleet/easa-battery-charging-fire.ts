import { canonicalJson, sha256Hex } from '../security/privacy'

/**
 * German DGUV Information 205-041, VdS 3103, GefStoffV & ArbStättV Lithium-Ion /
 * LiPo Agricultural Drone Battery Storage & Charging Fire-Safety Gate.
 */

export interface BatteryChargingSafetyInput {
  facilityName: string
  /** Total stored lithium battery energy in the room/cabinet (kWh). */
  totalStoredEnergyKwh: number
  /** EN 14470-1 Type 90 fireproof cabinet or F90/REI 90 separated fire compartment used. */
  en14470Type90OrF90CompartmentUsed: boolean
  /** Minimum separation distance to combustible farm materials (hay, straw, timber, diesel) in m. */
  separationToCombustiblesM: number
  /** Ambient charging temperature (C; charging LiPo < 0 C causes lithium plating & thermal runaway). */
  chargingAmbientTempC: number
  /** Smoke / thermal fire detector connected to farm alarm. */
  smokeAndThermalDetectorWired: boolean
  /** Appropriate fire suppression (F-500 / water cooling / dry sand quarantine drum) immediately at hand. */
  liIonExtinguisherAndQuarantineDrumReady: boolean
  /** True when batteries are charged unattended overnight inside a timber/hay barn. */
  unattendedOvernightChargingInBarn: boolean
  /** Damaged/swollen packs physically removed to outdoor fireproof quarantine drum. */
  damagedPacksQuarantinedOutdoors: boolean
}

export interface BatteryChargingSafetyVerdict {
  standard: 'DE-VdS-3103-DGUV-205-041-LiIon-v1'
  vdsEnergyTier: 'low_under_100kwh' | 'high_100kwh_plus'
  compliant: boolean
  violations: string[]
  warnings: string[]
  legalReferences: string[]
  certificateSha256: string
}

export function evaluateBatteryChargingFireSafety(input: BatteryChargingSafetyInput): BatteryChargingSafetyVerdict {
  const violations: string[] = []
  const warnings: string[] = []
  const legalReferences = [
    'VdS 3103 (Lithium Batteries Loss-Prevention Guidelines for Storage & Charging Areas)',
    'DGUV Information 205-041 (Fire Protection When Handling Lithium-Ion Batteries)',
    'German GefStoffV & ArbStättV (Workplace Hazardous-Energy & Fire Safety)',
  ]

  const vdsEnergyTier: BatteryChargingSafetyVerdict['vdsEnergyTier'] = input.totalStoredEnergyKwh >= 100
    ? 'high_100kwh_plus'
    : 'low_under_100kwh'

  if (vdsEnergyTier === 'high_100kwh_plus' && !input.en14470Type90OrF90CompartmentUsed) {
    violations.push(`VdS 3103 high-power tier (${input.totalStoredEnergyKwh} kWh >= 100 kWh): dedicated F90 / REI 90 fire compartment or EN 14470-1 Type 90 storage is mandatory.`)
  }
  else if (!input.en14470Type90OrF90CompartmentUsed && input.separationToCombustiblesM < 2.5) {
    violations.push(`VdS 3103 / DGUV 205-041: without a Type 90 safety cabinet, maintain >= 2.5 m clearance from combustible hay, straw, timber, or fuel (measured: ${input.separationToCombustiblesM} m).`)
  }

  if (input.chargingAmbientTempC < 0) {
    violations.push(`LiPo thermal-runaway guard: charging lithium cells below 0 C (${input.chargingAmbientTempC} C) induces metallic lithium plating and internal short circuits; pre-warm packs to >= 5 C.`)
  }
  else if (input.chargingAmbientTempC < 5 || input.chargingAmbientTempC > 40) {
    warnings.push(`Ambient charging temperature (${input.chargingAmbientTempC} C) is outside the optimal 5 to 40 C LiPo charging band.`)
  }

  if (!input.smokeAndThermalDetectorWired)
    violations.push('VdS 3103 / DGUV 205-041: battery charging rooms and docks require an interconnected smoke/thermal fire alarm.')
  if (!input.liIonExtinguisherAndQuarantineDrumReady)
    violations.push('DGUV 205-041: stage suitable lithium-ion fire suppression (water-cooling/F-500) and a fireproof dry-sand/vermiculite quarantine drum next to the charging station.')
  if (input.unattendedOvernightChargingInBarn)
    violations.push('VdS 3103 / farm insurer fire condition: unattended overnight LiPo charging inside combustible wooden or hay barns is prohibited.')
  if (!input.damagedPacksQuarantinedOutdoors)
    violations.push('DGUV 205-041 / ADR P911: swollen, punctured, or crash-damaged battery packs must be isolated immediately in an outdoor fireproof quarantine container.')

  const core = {
    standard: 'DE-VdS-3103-DGUV-205-041-LiIon-v1' as const,
    facilityName: input.facilityName.trim().slice(0, 120),
    vdsEnergyTier,
    compliant: violations.length === 0,
    violations,
    warnings,
    legalReferences,
  }

  return {
    ...core,
    certificateSha256: sha256Hex(canonicalJson(core)),
  }
}
