import { canonicalJson, sha256Hex } from '../security/privacy'

/**
 * EU Cross-Border Specific-Category Operations (Reg. (EU) 2019/947 Art. 13),
 * Standard Scenario Cross-Border Notification (Art. 12(4)), Third-Country Operator
 * Registration (Art. 41), and Cross-Border Aviation Liability Insurance
 * (Reg. (EC) 785/2004 Art. 7, LuftVG §37, LuftVZO §102).
 */

export const EU_EASA_MEMBER_STATES = [
  'AT', 'BE', 'BG', 'CH', 'CY', 'CZ', 'DE', 'DK', 'EE', 'ES', 'FI', 'FR', 'GR', 'HR',
  'HU', 'IE', 'IS', 'IT', 'LI', 'LT', 'LU', 'LV', 'MT', 'NL', 'NO', 'PL', 'PT', 'RO',
  'SE', 'SI', 'SK',
] as const

export interface EasaCrossBorderInput {
  /** ISO-2 country where the UAS operator is registered (e.g. 'DE', 'NL', or 'US'/'GB' for third-country). */
  operatorRegistrationCountryIso2: string
  /** ISO-2 EASA Member State where the flight will be conducted (e.g. 'DE', 'NL', 'FR'). */
  hostOperationCountryIso2: string
  operationCategory: 'open' | 'specific_sts' | 'specific_sora' | 'specific_luc'
  /** For Art. 13 Specific SORA cross-border flights: host NAA written confirmation of acceptability received. */
  hostNaaArt13ConfirmationReceived?: boolean
  /** Updated location-specific mitigations & local airspace rules submitted to host NAA (Art. 13(1)(b)). */
  localMitigationsUpdatedForHost?: boolean
  /** For STS cross-border flights (Art. 12(4)): declaration copy + confirmation sent to host NAA. */
  hostNaaStsNotificationSent?: boolean
  /** For third-country operators (Art. 41): registered in first EU/EASA Member State of operation. */
  registeredInFirstEuMemberState?: boolean
  /** Third-party liability insurance coverage limit in EUR (LuftVG §37 / Reg. (EC) 785/2004 floor 900,000 EUR). */
  insuranceCoverEur: number
  /** Policy explicitly covers the host country territory without excluding commercial agricultural/aerial work. */
  insuranceTerritoriallyValidInHost: boolean
  commercialAerialWorkCovered: boolean
  /** Host-country local language or English insurance certificate carried on site (LuftVZO §102). */
  insuranceCertificateCarriedOnSite: boolean
}

export interface EasaCrossBorderVerdict {
  standard: 'EASA-2019-947-Art13-Art41-EC785-2004-v1'
  permitted: boolean
  isCrossBorder: boolean
  isThirdCountryOperator: boolean
  violations: string[]
  warnings: string[]
  legalReferences: string[]
  verdictSha256: string
}

export function evaluateEasaCrossBorderCompliance(input: EasaCrossBorderInput): EasaCrossBorderVerdict {
  const violations: string[] = []
  const warnings: string[] = []
  const legalReferences = [
    'Implementing Regulation (EU) 2019/947 Art. 13 (Cross-Border Specific Operations & Host NAA Confirmation)',
    'Implementing Regulation (EU) 2019/947 Art. 12(4) (Cross-Border STS Declaration Notification)',
    'Implementing Regulation (EU) 2019/947 Art. 41 (Third-Country UAS Operator Registration)',
    'Regulation (EC) 785/2004 Art. 7 & German LuftVG §37 / LuftVZO §102 (Aviation Third-Party Liability Insurance)',
  ]

  const reg = input.operatorRegistrationCountryIso2.trim().toUpperCase()
  const host = input.hostOperationCountryIso2.trim().toUpperCase()
  const isEasaReg = (EU_EASA_MEMBER_STATES as readonly string[]).includes(reg)
  const isEasaHost = (EU_EASA_MEMBER_STATES as readonly string[]).includes(host)
  const isThirdCountryOperator = !isEasaReg
  const isCrossBorder = reg !== host

  if (!isEasaHost) {
    violations.push(`Host country "${host}" is outside the EASA Member State scope of Reg. (EU) 2019/947; verify local national civil aviation rules before flight.`)
  }

  if (isThirdCountryOperator && input.registeredInFirstEuMemberState !== true) {
    violations.push(`Reg. (EU) 2019/947 Art. 41: third-country operator (${reg}) must register in the first EASA Member State where it intends to operate and hold EASA-recognised pilot competency.`)
  }

  if (isCrossBorder && isEasaHost) {
    if (input.operationCategory === 'specific_sora') {
      if (input.localMitigationsUpdatedForHost !== true)
        violations.push(`Reg. (EU) 2019/947 Art. 13(1)(b): submit updated location-specific mitigations and host airspace procedures to the ${host} NAA before cross-border flight.`)
      if (input.hostNaaArt13ConfirmationReceived !== true)
        violations.push(`Reg. (EU) 2019/947 Art. 13(2): cross-border Specific-category flight in ${host} is prohibited until the host NAA issues written confirmation of acceptability.`)
    }
    else if (input.operationCategory === 'specific_sts') {
      if (input.hostNaaStsNotificationSent !== true)
        violations.push(`Reg. (EU) 2019/947 Art. 12(4): send a copy of the STS declaration and home-NAA confirmation to the ${host} NAA before operating across borders.`)
    }
    else if (input.operationCategory === 'specific_luc') {
      warnings.push(`Art. 13(3) LUC cross-border flight in ${host}: provide the host NAA with the LUC copy and location of intended operations before launch.`)
    }
  }

  if (!Number.isFinite(input.insuranceCoverEur) || input.insuranceCoverEur < 900_000) {
    violations.push(`Reg. (EC) 785/2004 / LuftVG §37: aviation third-party liability cover (${input.insuranceCoverEur} EUR) is below the 900,000 EUR (~750,000 SDR) statutory minimum.`)
  }
  if (!input.insuranceTerritoriallyValidInHost) {
    violations.push(`Reg. (EC) 785/2004: liability insurance policy does not explicitly extend territorial coverage to host state ${host}.`)
  }
  if (!input.commercialAerialWorkCovered) {
    violations.push('Reg. (EC) 785/2004 / LuftVZO §102: policy must explicitly cover commercial agricultural / aerial-work UAS operations (hobby-only cover is void).')
  }
  if (!input.insuranceCertificateCarriedOnSite) {
    violations.push('LuftVZO §102(4): written proof of valid aviation liability insurance must be carried on site during every operation.')
  }

  const core = {
    standard: 'EASA-2019-947-Art13-Art41-EC785-2004-v1' as const,
    operatorRegistrationCountryIso2: reg,
    hostOperationCountryIso2: host,
    permitted: violations.length === 0,
    isCrossBorder,
    isThirdCountryOperator,
    violations,
    warnings,
    legalReferences,
  }

  return {
    ...core,
    verdictSha256: sha256Hex(canonicalJson(core)),
  }
}
