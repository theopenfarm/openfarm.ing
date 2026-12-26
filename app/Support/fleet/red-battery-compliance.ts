import { requireFacts } from '../assessment-refusal'
import { canonicalJson, sha256Hex } from '../security/privacy'

/**
 * EU Radio Equipment Directive (RED 2014/53/EU / BNetzA / ETSI EN 300 328 / 440 / 220)
 * & EU Battery Regulation (EU) 2023/1542 / ADR Dangerous Goods (UN 3480/3481 / UN 38.3)
 * Compliance Gate for UAS & Autonomous Ground Robotics.
 */

export const RADIO_BANDS = ['eu_2400_ism', 'eu_5800_srd', 'eu_868_srd', 'us_915_fcc', 'lte_eu_cellular'] as const
export type RadioBand = typeof RADIO_BANDS[number]

export interface RedBatteryCheckInput {
  /** Radio links active on the aircraft, rover, or dock. */
  radioLinks: Array<{
    label: string
    band: RadioBand
    eirpDbm: number
    /** Required on 868 MHz, where the band limits it. */
    dutyCyclePct?: number
    ceMarkedAndRedDocOnFile: boolean
  }>
  /** Battery pack specifications for ADR transport & EU 2023/1542 compliance. */
  batteryEnergyWh: number
  un383TestSummaryOnFile: boolean
  packSwollenOrDamaged: boolean
  adrP911ContainmentUsed?: boolean
  storageStateOfChargePct: number
  /** True when transporting packs on public roads to fields. */
  roadTransportPlanned: boolean
  /** ADR Class 9 label, UN packaging & transport doc ready (mandatory for packs > 100 Wh). */
  adrClass9DocsAndPackagingReady?: boolean
  /** Digital Battery Passport ID (mandatory from 18 Feb 2027 for industrial/LMT packs > 2000 Wh under Reg. (EU) 2023/1542 Art. 77). */
  digitalBatteryPassportId?: string
  evaluatedAtIso?: string
}

export interface RedBatteryVerdict {
  standard: 'EU-RED-2014-53-ADR-Battery-2023-1542-v1'
  compliant: boolean
  adrFullClass9Required: boolean
  batteryPassportRequired: boolean
  violations: string[]
  warnings: string[]
  legalReferences: string[]
  verdictSha256: string
}

const BATTERY_PASSPORT_MANDATORY_MS = Date.parse('2027-02-18T00:00:00Z')

export function evaluateRedAndBatteryCompliance(input: RedBatteryCheckInput): RedBatteryVerdict {
  const violations: string[] = []
  const warnings: string[] = []
  const legalReferences = [
    'EU Radio Equipment Directive 2014/53/EU (RED) & BNetzA / ETSI EN 300 328, EN 300 440, EN 300 220',
    'ADR Dangerous Goods Transport (UN 3480 / UN 3481, SP 188, P903, P911) & UN 38.3',
    'EU Battery Regulation (EU) 2023/1542 (Art. 77 Digital Battery Passport from 18 Feb 2027)',
  ]

  const nowMs = input.evaluatedAtIso ? Date.parse(input.evaluatedAtIso) : Date.now()

  // 1. EU RED 2014/53/EU Radio Spectrum Checks
  for (const [index, link] of input.radioLinks.entries()) {
    if (!link.ceMarkedAndRedDocOnFile) {
      violations.push(`RED 2014/53/EU: radio link "${link.label}" lacks CE marking and EU Declaration of Conformity.`)
    }
    if (link.band === 'us_915_fcc') {
      violations.push(`RED 2014/53/EU / BNetzA: "${link.label}" uses US FCC 915 MHz band, which is illegal in the EU (conflicts with GSM-R/LTE). Switch to EU 868 MHz or 2.4 GHz.`)
    }
    else if (link.band === 'eu_2400_ism' && link.eirpDbm > 20) {
      violations.push(`ETSI EN 300 328: "${link.label}" 2.4 GHz EIRP (${link.eirpDbm} dBm) exceeds EU 20 dBm (100 mW) ceiling; disable US FCC high-power mode.`)
    }
    else if (link.band === 'eu_5800_srd' && link.eirpDbm > 14) {
      violations.push(`ETSI EN 300 440: "${link.label}" 5.8 GHz SRD EIRP (${link.eirpDbm} dBm) exceeds EU 14 dBm (25 mW) ceiling.`)
    }
    else if (link.band === 'eu_868_srd') {
      if (link.eirpDbm > 14)
        violations.push(`ETSI EN 300 220: "${link.label}" 868 MHz ERP (${link.eirpDbm} dBm) exceeds EU 14 dBm (25 mW) ceiling.`)
      requireFacts('868 MHz limits the duty cycle', { [`radioLinks[${index}].dutyCyclePct`]: link.dutyCyclePct })
      if (link.dutyCyclePct! > 1.0)
        violations.push(`ETSI EN 300 220: "${link.label}" 868 MHz duty cycle (${link.dutyCyclePct}%) exceeds 1.0% EU sub-band ceiling.`)
      else if (link.dutyCyclePct! > 0.1)
        warnings.push(`ETSI EN 300 220: "${link.label}" at ${link.dutyCyclePct}% suits 868.0 to 868.6 MHz; 868.7 to 869.2 MHz allows only 0.1%. The sub-band was not checked.`)
    }
  }

  // 2. ADR Dangerous Goods & UN 38.3 Lithium Battery Checks
  if (!input.un383TestSummaryOnFile) {
    violations.push('ADR / UN Manual of Tests and Criteria 38.3: valid UN 38.3 transport test summary must be on file for every lithium battery model.')
  }
  if (input.packSwollenOrDamaged) {
    if (input.roadTransportPlanned && input.adrP911ContainmentUsed !== true) {
      violations.push('ADR SP 376 / P911: transporting damaged or swollen lithium batteries on public roads is strictly prohibited without certified P911/LP906 thermal-runaway containment.')
    }
    else {
      violations.push('Damaged or swollen lithium battery pack must be quarantined in fire-safe outdoor storage and removed from flight/rover service immediately.')
    }
  }

  const adrFullClass9Required = input.batteryEnergyWh > 100
  if (input.roadTransportPlanned && adrFullClass9Required && input.adrClass9DocsAndPackagingReady !== true) {
    violations.push(`ADR UN 3480/3481 (SP 188 exceeded): battery pack (${input.batteryEnergyWh} Wh > 100 Wh) requires Class 9 dangerous-goods labels, UN-approved short-circuit-proof packaging, and ADR transport documentation.`)
  }
  if (input.storageStateOfChargePct > 65) {
    warnings.push(`LiPo/LiFePO4 long-term storage SoC (${input.storageStateOfChargePct}%) is elevated; store at 30-50% SoC in a ventilated, fire-segregated cabinet (DGUV / VdS 3103).`)
  }

  // 3. EU Battery Regulation (EU) 2023/1542 Art. 77 Digital Battery Passport (> 2 kWh from 18 Feb 2027)
  const batteryPassportRequired = input.batteryEnergyWh > 2000
  if (batteryPassportRequired && !String(input.digitalBatteryPassportId ?? '').trim()) {
    if (Number.isFinite(nowMs) && nowMs >= BATTERY_PASSPORT_MANDATORY_MS) {
      violations.push(`Reg. (EU) 2023/1542 Art. 77: industrial/LMT battery pack (${input.batteryEnergyWh} Wh > 2000 Wh) requires a Digital Battery Passport ID (mandatory since 18 Feb 2027).`)
    }
    else {
      warnings.push(`Reg. (EU) 2023/1542 Art. 77: pack exceeds 2000 Wh; obtain supplier Digital Battery Passport QR/ID ahead of the 18 February 2027 EU deadline.`)
    }
  }

  const core = {
    standard: 'EU-RED-2014-53-ADR-Battery-2023-1542-v1' as const,
    compliant: violations.length === 0,
    adrFullClass9Required,
    batteryPassportRequired,
    violations,
    warnings,
    legalReferences,
  }

  return {
    ...core,
    verdictSha256: sha256Hex(canonicalJson(core)),
  }
}
