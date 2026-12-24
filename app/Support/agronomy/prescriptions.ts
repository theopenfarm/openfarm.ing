import { Buffer } from 'node:buffer'
import { createPrivateKey, createPublicKey, sign, verify } from 'node:crypto'
import { canonicalJson, sha256Hex } from '../security/privacy'

/**
 * Precision-agriculture supply-chain integrity, ISOXML prescription signing,
 * regulatory safety clamps (Düngeverordnung / Pflanzenschutzgesetz), read-only
 * tractor CAN/ISOBUS diode validation, signed edge AI models, and optical/thermal
 * camera anti-tamper & calibration watchdog.
 */

export type PrescriptionProductKind = 'nitrogen_fertiliser' | 'plant_protection' | 'seed' | 'lime'

export interface PrescriptionZone {
  zoneId: string
  ratePerHa: number
  unit: 'kg_n_ha' | 'l_ha' | 'kg_ha'
  /** Minimum distance from this zone to nearest surface waterway or protected hedge (m). */
  waterwayDistanceM: number
  /** A closed plant cover, green all year, lies along the water: the plant-protection distance is then 5 m. */
  greenStripAlongWater?: boolean
  /** True when this zone lies in a nitrate-designated red zone (Rote Gebiete). */
  nitrateVulnerableZone?: boolean
}

export interface PrescriptionSafetyInput {
  farmId: number
  fieldId: number
  productKind: PrescriptionProductKind
  productName: string
  /** Whether a Pflanzenschutzgesetz §18 aerial exemption is on file (for aerial spraying). */
  deliveryMode: 'tractor_isobus' | 'aerial_drone'
  aerialSprayExemptionRef?: string | null
  /** Optional expiry date (ISO 8601) for the PflSchG §18 aerial spraying exemption. */
  aerialSprayExemptionExpiresAt?: string | null
  /** Optional qualifying terrain under PflSchG §18(2): steep_vineyard or forestry_crown. */
  aerialTerrainCategory?: 'steep_vineyard' | 'forestry_crown' | 'other'
  /** Optional advance public/authority notification lead time in hours (PflSchG §18(3) requires >= 48 h). */
  aerialAdvanceNoticeHours?: number
  /** True if any zone lies on a sealed/non-agricultural surface (yard, road, gravel - prohibited under PflSchG §12(2)). */
  sealedOrNonAgriculturalSurface?: boolean
  nonAgriculturalExemptionRef?: string | null
  /** True if any zone lies in a PflSchAnwV §4 protected area (NSG, Nationalpark, WSG Zone I/II, FFH). */
  inPflSchAnwVProtectedArea?: boolean
  protectedAreaExemptionRef?: string | null
  hopperPayloadKg?: number
  zones: PrescriptionZone[]
  /** Cumulative nitrogen already applied to this field this season (kg N/ha). */
  seasonNitrogenAppliedKgHa?: number
  /**
   * The field's nitrogen requirement for the season (kg N/ha), as determined
   * under Düngeverordnung sec. 4 before any nitrogen is applied, and already
   * reduced as sec. 13a requires on land in a red area. The season's total
   * nitrogen may not exceed it.
   */
  nitrogenRequirementKgHa?: number
}

export interface PrescriptionSafetyVerdict {
  allowed: boolean
  violations: string[]
  warnings: string[]
  maxAppliedRate: number
}

const LEGAL_LIMITS = {
  /** A safety clamp on any one pass, not a legal limit (kg N/ha). */
  maxSingleNitrogenPassKgHa: 120,
  maxPlantProtectionLHa: 8.0,
  /** PflSchAnwV sec. 4a: 10 m from the top of the bank, 5 m behind a closed strip that is green all year. */
  minWaterwayBufferPlantProtectionM: 10,
  minWaterwayBufferGreenStripM: 5,
  minWaterwayBufferNitrogenM: 4,
  maxHeavyLiftHopperKg: 40,
}

const VALID_PRODUCT_KINDS = new Set<PrescriptionProductKind>(['nitrogen_fertiliser', 'plant_protection', 'seed', 'lime'])
const VALID_DELIVERY_MODES = new Set(['tractor_isobus', 'aerial_drone'])
const MAX_PRESCRIPTION_ZONES = 200

export function validateAgronomicSafetyClamps(input: PrescriptionSafetyInput): PrescriptionSafetyVerdict {
  const violations: string[] = []
  const warnings: string[] = []

  if (!VALID_PRODUCT_KINDS.has(input.productKind)) {
    violations.push(`Unsupported productKind "${String(input.productKind)}"; must be nitrogen_fertiliser, plant_protection, seed, or lime.`)
  }
  if (!VALID_DELIVERY_MODES.has(input.deliveryMode)) {
    violations.push(`Unsupported deliveryMode "${String(input.deliveryMode)}"; must be tractor_isobus or aerial_drone.`)
  }

  if (!Array.isArray(input.zones) || input.zones.length === 0) {
    violations.push('Prescription must contain at least one treatment zone.')
  }
  else if (input.zones.length > MAX_PRESCRIPTION_ZONES) {
    violations.push(`Prescription exceeds maximum ${MAX_PRESCRIPTION_ZONES} zones (${input.zones.length} supplied).`)
  }

  if (input.productKind === 'plant_protection' && input.sealedOrNonAgriculturalSurface && !String(input.nonAgriculturalExemptionRef ?? '').trim()) {
    violations.push('Plant protection on sealed or non-agricultural surfaces is prohibited under Pflanzenschutzgesetz sec. 12(2) without an explicit exemption reference.')
  }

  if (input.productKind === 'plant_protection' && input.inPflSchAnwVProtectedArea && !String(input.protectedAreaExemptionRef ?? '').trim()) {
    violations.push('Plant protection inside a designated protected area (NSG, Nationalpark, FFH, WSG Zone I/II) is prohibited under PflSchAnwV sec. 4 without written exemption.')
  }

  if (input.deliveryMode === 'aerial_drone' && input.productKind === 'plant_protection') {
    if (!String(input.aerialSprayExemptionRef ?? '').trim()) {
      violations.push('Aerial application of plant protection products is prohibited under Pflanzenschutzgesetz sec. 18 without a recorded exemption reference.')
    }
    if (input.aerialSprayExemptionExpiresAt !== undefined && input.aerialSprayExemptionExpiresAt !== null) {
      const expMs = Date.parse(input.aerialSprayExemptionExpiresAt)
      if (!Number.isFinite(expMs) || expMs <= Date.now())
        violations.push('Pflanzenschutzgesetz sec. 18 aerial spraying exemption has expired or has an unreadable expiry date.')
    }
    if (input.aerialTerrainCategory !== undefined && input.aerialTerrainCategory !== 'steep_vineyard' && input.aerialTerrainCategory !== 'forestry_crown') {
      violations.push('Pflanzenschutzgesetz sec. 18(2) restricts aerial PPP exemptions to steep-slope vineyards or forestry crowns.')
    }
    if (input.aerialAdvanceNoticeHours !== undefined && (!Number.isFinite(input.aerialAdvanceNoticeHours) || input.aerialAdvanceNoticeHours < 48)) {
      violations.push('Pflanzenschutzgesetz sec. 18(3) requires at least 48 hours advance notification before aerial PPP application.')
    }
  }

  if (input.deliveryMode === 'aerial_drone' && input.hopperPayloadKg !== undefined) {
    if (!Number.isFinite(input.hopperPayloadKg) || input.hopperPayloadKg < 0) {
      violations.push('Hopper payload must be a finite non-negative number.')
    }
    else if (input.hopperPayloadKg > LEGAL_LIMITS.maxHeavyLiftHopperKg) {
      violations.push(`Hopper payload ${input.hopperPayloadKg} kg exceeds Class C heavy-lift cap (${LEGAL_LIMITS.maxHeavyLiftHopperKg} kg).`)
    }
  }

  let maxAppliedRate = 0
  const rawSeasonN = input.seasonNitrogenAppliedKgHa ?? 0
  const seasonBaseN = Number.isFinite(rawSeasonN) && rawSeasonN >= 0 ? rawSeasonN : Number.NaN
  if (!Number.isFinite(seasonBaseN)) {
    violations.push('Cumulative seasonal nitrogen (seasonNitrogenAppliedKgHa) must be a finite non-negative number.')
  }
  // The season's nitrogen is capped by the field's own determined requirement.
  // 170 kg N/ha is a different limit, on organic fertiliser nitrogen only.
  const requirementN = input.nitrogenRequirementKgHa
  const requirementKnown = typeof requirementN === 'number' && Number.isFinite(requirementN) && requirementN >= 0
  if (input.productKind === 'nitrogen_fertiliser' && !requirementKnown)
    violations.push('Record the field\'s nitrogen requirement for the season (nitrogenRequirementKgHa, Düngeverordnung sec. 4) before prescribing nitrogen.')

  const boundedZones = Array.isArray(input.zones) ? input.zones.slice(0, MAX_PRESCRIPTION_ZONES) : []
  const ids = new Set<string>()
  const unit = input.productKind === 'nitrogen_fertiliser' ? 'kg_n_ha' : input.productKind === 'plant_protection' ? 'l_ha' : 'kg_ha'
  let hasNitrateZone = false

  for (let i = 0; i < boundedZones.length; i++) {
    const zone = boundedZones[i]
    if (!zone || typeof zone !== 'object') {
      violations.push(`Zone #${i + 1}: malformed null or non-object zone entry.`)
      continue
    }
    const zoneLabel = String(zone.zoneId ?? `#${i + 1}`)
    if (typeof zone.zoneId !== 'string' || !zone.zoneId.trim() || ids.has(zone.zoneId.trim()) || /[\x00-\x1F]/.test(zone.zoneId))
      violations.push(`Zone #${i + 1} requires a unique nonblank identifier.`)
    else
      ids.add(zone.zoneId.trim())
    if (zone.unit !== unit)
      violations.push(`Zone ${zoneLabel}: ${input.productKind} requires ${unit}.`)
    if (zone.nitrateVulnerableZone) hasNitrateZone = true

    if (typeof zone.ratePerHa !== 'number' || !Number.isFinite(zone.ratePerHa) || zone.ratePerHa < 0) {
      violations.push(`Zone ${zoneLabel}: invalid negative or non-finite dosage rate.`)
      continue
    }
    maxAppliedRate = Math.max(maxAppliedRate, zone.ratePerHa)

    const waterwayValid = typeof zone.waterwayDistanceM === 'number' && Number.isFinite(zone.waterwayDistanceM) && zone.waterwayDistanceM >= 0
    if ((input.productKind === 'nitrogen_fertiliser' || input.productKind === 'plant_protection') && zone.ratePerHa > 0 && !waterwayValid) {
      violations.push(`Zone ${zoneLabel}: valid non-negative waterwayDistanceM is mandatory for regulated applications.`)
      continue
    }

    if (input.productKind === 'nitrogen_fertiliser') {
      if (zone.ratePerHa > LEGAL_LIMITS.maxSingleNitrogenPassKgHa)
        violations.push(`Zone ${zoneLabel}: ${zone.ratePerHa} kg N/ha exceeds single-pass safety clamp (${LEGAL_LIMITS.maxSingleNitrogenPassKgHa} kg N/ha).`)

      if (requirementKnown && Number.isFinite(seasonBaseN) && seasonBaseN + zone.ratePerHa > requirementN)
        violations.push(`Zone ${zoneLabel}: seasonal total ${seasonBaseN + zone.ratePerHa} kg N/ha exceeds the field's determined nitrogen requirement (${requirementN} kg N/ha, Düngeverordnung sec. 3).`)

      if (zone.ratePerHa > 0 && zone.waterwayDistanceM < LEGAL_LIMITS.minWaterwayBufferNitrogenM)
        violations.push(`Zone ${zoneLabel}: ${zone.waterwayDistanceM} m waterway distance breaches ${LEGAL_LIMITS.minWaterwayBufferNitrogenM} m fertiliser setback.`)
    }

    if (input.productKind === 'plant_protection') {
      if (zone.ratePerHa > LEGAL_LIMITS.maxPlantProtectionLHa)
        violations.push(`Zone ${zoneLabel}: ${zone.ratePerHa} L/ha exceeds plant-protection safety clamp (${LEGAL_LIMITS.maxPlantProtectionLHa} L/ha).`)

      const waterBufferM = zone.greenStripAlongWater === true ? LEGAL_LIMITS.minWaterwayBufferGreenStripM : LEGAL_LIMITS.minWaterwayBufferPlantProtectionM
      if (zone.ratePerHa > 0 && zone.waterwayDistanceM < waterBufferM)
        violations.push(`Zone ${zoneLabel}: ${zone.waterwayDistanceM} m waterway distance breaches the ${waterBufferM} m buffer of the Pflanzenschutz-Anwendungsverordnung sec. 4a.`)
    }
  }

  if (hasNitrateZone && input.productKind === 'nitrogen_fertiliser')
    warnings.push('Zone in a red area (Rotes Gebiet): the nitrogen requirement must already carry the reduction Düngeverordnung sec. 13a requires.')

  return {
    allowed: violations.length === 0,
    violations,
    warnings,
    maxAppliedRate,
  }
}

export interface SignedIsoxmlManifest {
  version: 1
  algorithm: 'ed25519'
  keyId: string
  farmId: number
  fieldId: number
  taskDataSha256: string
  productKind: PrescriptionProductKind
  productName: string
  maxAppliedRate: number
  createdAt: string
  signatureBase64Url: string
}

export function signIsoxmlPrescription(input: {
  taskDataXml: string
  safetyInput: PrescriptionSafetyInput
  privateKeyPem: string
  keyId: string
  now?: Date
}): { ok: true, manifest: SignedIsoxmlManifest, safety: PrescriptionSafetyVerdict } | { ok: false, safety: PrescriptionSafetyVerdict } {
  const safety = validateAgronomicSafetyClamps(input.safetyInput)
  if (!safety.allowed)
    return { ok: false, safety }

  const body = {
    version: 1 as const,
    algorithm: 'ed25519' as const,
    keyId: input.keyId,
    farmId: input.safetyInput.farmId,
    fieldId: input.safetyInput.fieldId,
    taskDataSha256: sha256Hex(input.taskDataXml),
    productKind: input.safetyInput.productKind,
    productName: input.safetyInput.productName,
    maxAppliedRate: safety.maxAppliedRate,
    createdAt: (input.now ?? new Date()).toISOString(),
  }

  const sig = sign(null, Buffer.from(canonicalJson(body), 'utf8'), createPrivateKey(input.privateKeyPem))
  return {
    ok: true,
    safety,
    manifest: {
      ...body,
      signatureBase64Url: sig.toString('base64url'),
    },
  }
}

export function verifyIsoxmlPrescription(
  taskDataXml: string,
  manifest: SignedIsoxmlManifest,
  publicKeyPem: string,
): { valid: boolean, reason?: string } {
  if (sha256Hex(taskDataXml) !== manifest.taskDataSha256)
    return { valid: false, reason: 'TASKDATA.XML SHA-256 digest mismatch (file tampered or corrupted in transit).' }

  const body = {
    version: manifest.version,
    algorithm: manifest.algorithm,
    keyId: manifest.keyId,
    farmId: manifest.farmId,
    fieldId: manifest.fieldId,
    taskDataSha256: manifest.taskDataSha256,
    productKind: manifest.productKind,
    productName: manifest.productName,
    maxAppliedRate: manifest.maxAppliedRate,
    createdAt: manifest.createdAt,
  }

  try {
    const sig = Buffer.from(manifest.signatureBase64Url, 'base64url')
    const ok = verify(null, Buffer.from(canonicalJson(body), 'utf8'), createPublicKey(publicKeyPem), sig)
    return ok ? { valid: true } : { valid: false, reason: 'Ed25519 prescription signature verification failed.' }
  }
  catch {
    return { valid: false, reason: 'Malformed signature or public key.' }
  }
}

export interface SignedEdgeModelBundle {
  modelId: string
  runtime: 'onnx' | 'tensorrt' | 'hailo'
  version: string
  weightsSha256: string
  labelsSha256: string
  signedAt: string
  signatureBase64Url: string
}

export function signEdgeModelBundle(
  bundle: Omit<SignedEdgeModelBundle, 'signatureBase64Url'>,
  privateKeyPem: string,
): SignedEdgeModelBundle {
  const sig = sign(null, Buffer.from(canonicalJson(bundle), 'utf8'), createPrivateKey(privateKeyPem))
  return { ...bundle, signatureBase64Url: sig.toString('base64url') }
}

export function verifyEdgeModelBundle(
  bundle: SignedEdgeModelBundle,
  actualWeightsSha256: string,
  actualLabelsSha256: string,
  publicKeyPem: string,
): { valid: boolean, reason?: string } {
  if (actualWeightsSha256.toLowerCase() !== bundle.weightsSha256.toLowerCase())
    return { valid: false, reason: 'Model weights SHA-256 mismatch (possible weight poisoning).' }
  if (actualLabelsSha256.toLowerCase() !== bundle.labelsSha256.toLowerCase())
    return { valid: false, reason: 'Model class-label manifest SHA-256 mismatch.' }

  const unsigned = {
    modelId: bundle.modelId,
    runtime: bundle.runtime,
    version: bundle.version,
    weightsSha256: bundle.weightsSha256,
    labelsSha256: bundle.labelsSha256,
    signedAt: bundle.signedAt,
  }
  try {
    const ok = verify(null, Buffer.from(canonicalJson(unsigned), 'utf8'), createPublicKey(publicKeyPem), Buffer.from(bundle.signatureBase64Url, 'base64url'))
    return ok ? { valid: true } : { valid: false, reason: 'Edge model Ed25519 signature invalid.' }
  }
  catch {
    return { valid: false, reason: 'Malformed model signature or key.' }
  }
}

/**
 * Validates hardware read-only CAN/ISOBUS telemetry gateway configuration (#21)
 * so cloud/gateway compromise can never inject steering, PTO, or boom frames.
 */
export function validateCanTelemetryDiode(config: {
  busName: string
  txHardwareDisabled: boolean
  optoIsolated: boolean
  allowClass3Write: boolean
}): { compliant: boolean, reasons: string[] } {
  const reasons: string[] = []
  if (!config.txHardwareDisabled)
    reasons.push(`CAN bus "${config.busName}" must have TX pin hardware-disabled (listen-only diode).`)
  if (!config.optoIsolated)
    reasons.push(`CAN bus "${config.busName}" should be galvanically/opto-isolated from telemetry compute.`)
  if (config.allowClass3Write)
    reasons.push('Direct cloud-to-ISOBUS Class 3 steering/PTO/boom writes are prohibited.')
  return { compliant: reasons.length === 0, reasons }
}

/**
 * Optical & thermal camera anti-tamper, blinding, spray-paint occlusion,
 * thermal-foil evasion, and radiometric calibration drift watchdog (#23 + #48).
 */
export interface VisionIntegritySnapshot {
  /** Normalized Shannon entropy of frame (0..1); sudden drop < 0.18 indicates spray paint or lens cover. */
  frameEntropy: number
  /** Percentage of pixels clipped at max intensity (0..100); > 85% indicates IR/visible laser blinding. */
  saturatedPixelsPercent: number
  /** Moving cold-silhouette anomaly colder than ambient background (Mylar/thermal foil evasion). */
  coldSilhouetteMoving?: boolean
  /** Radiometric blackbody / reflectance calibration drift (degrees C or % reflectance). */
  calibrationDriftC?: number
}

export function assessVisionCalibrationHealth(snapshot: VisionIntegritySnapshot): {
  healthy: boolean
  tamperSuspected: boolean
  evasionSuspected: boolean
  reasons: string[]
} {
  const reasons: string[] = []
  let tamperSuspected = false
  let evasionSuspected = false

  if (!Number.isFinite(snapshot.frameEntropy) || snapshot.frameEntropy < 0 || snapshot.frameEntropy > 1) {
    tamperSuspected = true
    reasons.push('Frame entropy telemetry is non-finite or outside [0, 1]; failing closed as camera tamper.')
  }
  else if (snapshot.frameEntropy < 0.18) {
    tamperSuspected = true
    reasons.push(`Frame entropy collapsed (${snapshot.frameEntropy.toFixed(2)} < 0.18): lens occlusion or spray-paint tamper suspected.`)
  }

  if (!Number.isFinite(snapshot.saturatedPixelsPercent) || snapshot.saturatedPixelsPercent < 0 || snapshot.saturatedPixelsPercent > 100) {
    tamperSuspected = true
    reasons.push('Saturated-pixel telemetry is non-finite or outside [0, 100]; failing closed as camera tamper.')
  }
  else if (snapshot.saturatedPixelsPercent > 85) {
    tamperSuspected = true
    reasons.push(`Sensor saturation ${snapshot.saturatedPixelsPercent}% (> 85%): IR/optical blinding attack suspected.`)
  }

  if (snapshot.coldSilhouetteMoving) {
    evasionSuspected = true
    reasons.push('Moving sub-ambient thermal silhouette detected (possible thermal-foil evasion attempt); cross-checking radar/gate triggers.')
  }

  if (snapshot.calibrationDriftC !== undefined) {
    if (!Number.isFinite(snapshot.calibrationDriftC)) {
      tamperSuspected = true
      reasons.push('Radiometric calibration drift telemetry is non-finite; quarantining prescription outputs.')
    }
    else if (Math.abs(snapshot.calibrationDriftC) > 3.5) {
      reasons.push(`Radiometric calibration drift ${snapshot.calibrationDriftC} C exceeds +/-3.5 C tolerance; quarantining prescription outputs.`)
    }
  }

  return {
    healthy: reasons.length === 0,
    tamperSuspected,
    evasionSuspected,
    reasons,
  }
}
