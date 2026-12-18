import type { PrescriptionProductKind, PrescriptionSafetyVerdict, PrescriptionZone, SignedIsoxmlManifest } from './prescriptions'
import { createPrivateKey, createPublicKey } from 'node:crypto'
import { generateC2KeyPair } from '../security/c2-integrity'
import { isProductionEnv } from '../security/key-material'
import { signIsoxmlPrescription, validateAgronomicSafetyClamps } from './prescriptions'

/**
 * ISO 11783-10 (`TASKDATA.XML`) and GeoJSON variable-rate prescription
 * generator with non-bypassable agronomic safety clamps and Ed25519 signing.
 */

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}

export interface IsoxmlPrescriptionRequest {
  farmId: number
  farmName: string
  fieldId: number
  fieldName: string
  crop: string
  productKind: PrescriptionProductKind
  productName: string
  deliveryMode?: 'tractor_isobus' | 'aerial_drone'
  aerialSprayExemptionRef?: string | null
  hopperPayloadKg?: number
  seasonNitrogenAppliedKgHa?: number
  zones: Array<PrescriptionZone & {
    polygon?: [number, number][]
    areaHa?: number
  }>
  privateKeyPem?: string
  keyId?: string
  now?: Date
}

export interface GeneratedPrescriptionBundle {
  ok: true
  taskDataXml: string
  geoJson: Record<string, unknown>
  manifest: SignedIsoxmlManifest
  publicKeyPem?: string
  safety: PrescriptionSafetyVerdict
}

export function generateSignedIsoxmlBundle(
  input: IsoxmlPrescriptionRequest,
): GeneratedPrescriptionBundle | { ok: false, safety: PrescriptionSafetyVerdict } {
  const now = input.now ?? new Date()
  const safeFarmId = Number.isSafeInteger(input.farmId) && input.farmId > 0 ? input.farmId : null
  const safeFieldId = Number.isSafeInteger(input.fieldId) && input.fieldId > 0 ? input.fieldId : null
  const safetyInput = {
    farmId: safeFarmId ?? 0,
    fieldId: safeFieldId ?? 0,
    productKind: input.productKind,
    productName: input.productName,
    deliveryMode: input.deliveryMode ?? 'tractor_isobus' as const,
    aerialSprayExemptionRef: input.aerialSprayExemptionRef ?? null,
    hopperPayloadKg: input.hopperPayloadKg,
    seasonNitrogenAppliedKgHa: input.seasonNitrogenAppliedKgHa ?? 0,
    zones: input.zones,
  }

  const safety = validateAgronomicSafetyClamps(safetyInput)
  if (!safeFarmId || !safeFieldId) {
    return {
      ok: false,
      safety: {
        ...safety,
        allowed: false,
        violations: [...safety.violations, 'farmId and fieldId must be positive safe integers.'],
      },
    }
  }
  for (const zone of input.zones) {
    if (zone.polygon && zone.polygon.length > 0) {
      const badCoord = zone.polygon.some(pt =>
        !Array.isArray(pt) || pt.length < 2
        || !Number.isFinite(pt[0]) || pt[0] < -180 || pt[0] > 180
        || !Number.isFinite(pt[1]) || pt[1] < -90 || pt[1] > 90,
      )
      if (badCoord) {
        return {
          ok: false,
          safety: {
            ...safety,
            allowed: false,
            violations: [...safety.violations, `Zone ${zone.zoneId}: polygon contains non-finite or out-of-range WGS-84 coordinates.`],
          },
        }
      }
    }
  }
  if (!safety.allowed)
    return { ok: false, safety }

  const pfdName = escapeXml(input.fieldName)
  const frmName = escapeXml(input.farmName)
  const pdtName = escapeXml(input.productName)
  const cropName = escapeXml(input.crop || 'Arable')

  const closeRing = (pts: [number, number][]): [number, number][] => {
    if (pts.length < 3)
      return [[0, 0], [0.001, 0], [0.001, 0.001], [0, 0.001], [0, 0]]
    const first = pts[0]!
    const last = pts[pts.length - 1]!
    if (first[0] === last[0] && first[1] === last[1])
      return pts
    return [...pts, [first[0], first[1]]]
  }

  const treatmentLines = input.zones.map((zone, idx) => {
    const rateInt = Math.round(zone.ratePerHa * 100)
    const closedPoly = closeRing(zone.polygon && zone.polygon.length >= 3 ? zone.polygon : [[0, 0], [0.001, 0], [0.001, 0.001], [0, 0.001]])
    const polyPoints = closedPoly
      .map(([lon, lat]) => `        <PNT A="2" C="${lat.toFixed(7)}" D="${lon.toFixed(7)}" />`)
      .join('\n')
    return [
      `    <TZN A="${idx + 1}" B="${escapeXml(zone.zoneId)}">`,
      `      <PLN A="1">`,
      `        <LSG A="1">`,
      polyPoints,
      `        </LSG>`,
      `      </PLN>`,
      `      <PDV A="0006" B="${rateInt}" C="PDT1" />`,
      `    </TZN>`,
    ].join('\n')
  }).join('\n')

  const taskDataXml = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<ISO11783_TaskFile VersionMajor="4" VersionMinor="2" ManagementSoftwareManufacturer="Open Farming" ManagementSoftwareVersion="1.0" DataTransferOrigin="1">`,
    `  <FRM A="FRM${input.farmId}" B="${frmName}" />`,
    `  <CTP A="CTP1" B="${cropName}" />`,
    `  <PDT A="PDT1" B="${pdtName}" />`,
    `  <PFD A="PFD${input.fieldId}" C="${pfdName}" E="FRM${input.farmId}" F="CTP1" />`,
    `  <TSK A="TSK${input.fieldId}" B="OpenFarming ${pdtName}" E="FRM${input.farmId}" F="PFD${input.fieldId}" G="1">`,
    treatmentLines,
    `  </TSK>`,
    `</ISO11783_TaskFile>`,
  ].join('\n')

  const geoJson = {
    type: 'FeatureCollection',
    name: `${input.fieldName} - ${input.productName}`,
    properties: {
      farmId: input.farmId,
      fieldId: input.fieldId,
      crop: input.crop,
      productKind: input.productKind,
      productName: input.productName,
      generatedAt: now.toISOString(),
    },
    features: input.zones.map(zone => ({
      type: 'Feature',
      properties: {
        zoneId: zone.zoneId,
        ratePerHa: zone.ratePerHa,
        unit: zone.unit,
        areaHa: zone.areaHa ?? 0,
        waterwayDistanceM: zone.waterwayDistanceM,
        nitrateVulnerableZone: Boolean(zone.nitrateVulnerableZone),
      },
      geometry: {
        type: 'Polygon',
        coordinates: [closeRing(zone.polygon && zone.polygon.length >= 3 ? zone.polygon : [[0, 0], [0.001, 0], [0.001, 0.001], [0, 0.001]])],
      },
    })),
  }

  let privateKeyPem = input.privateKeyPem?.trim() || String(process.env.OPENFARM_ISOXML_SIGNING_PRIVATE_KEY_PEM ?? '').trim()
  let signingPublicKeyPem: string | undefined
  if (privateKeyPem) {
    try {
      signingPublicKeyPem = createPublicKey(createPrivateKey(privateKeyPem))
        .export({ type: 'spki', format: 'pem' })
        .toString()
    }
    catch {
      return {
        ok: false,
        safety: {
          ...safety,
          allowed: false,
          violations: [...safety.violations, 'Configured ISOXML Ed25519 signing key is invalid.'],
        },
      }
    }
  }
  else {
    if (isProductionEnv()) {
      return {
        ok: false,
        safety: {
          ...safety,
          allowed: false,
          violations: [...safety.violations, 'OPENFARM_ISOXML_SIGNING_PRIVATE_KEY_PEM is required in production.'],
        },
      }
    }
    const pair = generateC2KeyPair()
    privateKeyPem = pair.privateKeyPem
    signingPublicKeyPem = pair.publicKeyPem
  }

  const signed = signIsoxmlPrescription({
    taskDataXml,
    safetyInput,
    privateKeyPem,
    keyId: input.keyId ?? 'openfarming-prescription-v1',
    now,
  })
  if (!signed.ok)
    return signed

  return {
    ok: true,
    taskDataXml,
    geoJson,
    manifest: signed.manifest,
    ...(signingPublicKeyPem ? { publicKeyPem: signingPublicKeyPem } : {}),
    safety: signed.safety,
  }
}
