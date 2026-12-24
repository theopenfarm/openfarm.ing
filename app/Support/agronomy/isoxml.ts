import type { PrescriptionProductKind, PrescriptionSafetyVerdict, PrescriptionZone, SignedIsoxmlManifest } from './prescriptions'
import { createPrivateKey, createPublicKey } from 'node:crypto'
import { log } from '@stacksjs/logging'
import { generateC2KeyPair } from '../security/c2-integrity'
import { isProductionEnv } from '../security/key-material'
import { prescriptionGeometry } from './prescription-geometry'
import { signIsoxmlPrescription, validateAgronomicSafetyClamps } from './prescriptions'
import { pemFromEnv } from '../security/pem-env'
import { escapeMarkup, withoutForbiddenControls } from '../markup'

/**
 * ISO 11783-10 (`TASKDATA.XML`) and GeoJSON variable-rate prescription
 * generator with non-bypassable agronomic safety clamps and Ed25519 signing.
 */

function escapeXml(value: unknown, maxLen?: number): string {
  // ISOXML caps attribute lengths, so the text is trimmed and cut before it is
  // escaped: the cut never lands inside an entity.
  const cleaned = withoutForbiddenControls(value).trim()
  return escapeMarkup(maxLen && maxLen > 0 ? cleaned.slice(0, maxLen) : cleaned)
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
  /** The field's determined nitrogen requirement for the season (kg N/ha). */
  nitrogenRequirementKgHa?: number
  fieldBoundary?: [number, number][]
  excludedRings?: [number, number][][]
  fieldHectares?: number
  nitrogenFraction?: number
  revision?: string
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
    nitrogenRequirementKgHa: input.nitrogenRequirementKgHa,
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
  if (!safety.allowed)
    return { ok: false, safety }
  const refuse = (message: string) => ({ ok: false as const, safety: { ...safety, allowed: false, violations: [message] } })
  const geometryError = prescriptionGeometry(input)
  if (geometryError)
    return refuse(geometryError)
  const nitrogen = input.productKind === 'nitrogen_fertiliser'
  const fraction = nitrogen ? input.nitrogenFraction : 1
  if (!fraction || !Number.isFinite(fraction) || fraction <= 0 || fraction > 1 || (nitrogen && input.seasonNitrogenAppliedKgHa == null))
    return refuse('Record seasonal nitrogen and the fertiliser nitrogen mass fraction.')
  // ISOBUS dictionary DDI 1 uses 0.01 mm³/m² per bit, DDI 6 uses 1 mg/m².
  // A controller dispenses product mass, not elemental nitrogen.
  const liquid = input.productKind === 'plant_protection'
  const ddi = liquid ? '0001' : '0006'
  const scale = (liquid ? 10000 : 100) / fraction
  if (input.zones.some(z => z.ratePerHa * scale > 2147483647 || (z.ratePerHa > 0 && z.ratePerHa * scale < 1)))
    return refuse('A rate falls outside controller resolution or range.')

  const pfdName = escapeXml(input.fieldName, 32)
  const frmName = escapeXml(input.farmName, 32)
  const pdtName = escapeXml(input.productName, 32)
  const cropName = escapeXml(input.crop || 'Arable', 32)
  const tskDesignator = escapeXml(`OpenFarming ${String(input.productName ?? '')}`, 32)

  const closeRing = (pts: [number, number][]): [number, number][] => {
    const first = pts[0]!
    const last = pts[pts.length - 1]!
    if (first[0] === last[0] && first[1] === last[1])
      return pts
    return [...pts, [first[0], first[1]]]
  }

  const defaultZeroZone = [
    `    <TZN A="0" B="DefaultZero">`,
    `      <PDV A="${ddi}" B="0" C="PDT1" />`,
    `    </TZN>`,
  ].join('\n')

  const treatmentLines = [
    defaultZeroZone,
    ...input.zones.map((zone, idx) => {
      const rateInt = Math.floor(zone.ratePerHa * scale)
      const closedPoly = closeRing(zone.polygon!)
      const polyPoints = closedPoly
        .map(([lon, lat]) => `        <PNT A="2" C="${lat.toFixed(7)}" D="${lon.toFixed(7)}" />`)
        .join('\n')
      return [
        `    <TZN A="${idx + 1}" B="${escapeXml(zone.zoneId, 32)}">`,
        // PLN A: 1 is a partfield boundary, 2 a treatment zone (ISO 11783-10).
        `      <PLN A="2">`,
        `        <LSG A="1">`,
        polyPoints,
        `        </LSG>`,
        `      </PLN>`,
        `      <PDV A="${ddi}" B="${rateInt}" C="PDT1" />`,
        `    </TZN>`,
      ].join('\n')
    }),
  ].join('\n')

  const zonesAreaHa = input.zones.reduce((sum, z) => sum + (Number.isFinite(z.areaHa) && (z.areaHa ?? 0) > 0 ? z.areaHa! : 0), 0)
  const resolvedHa = Number.isFinite(input.fieldHectares) && (input.fieldHectares ?? 0) > 0
    ? input.fieldHectares!
    : (zonesAreaHa > 0 ? zonesAreaHa : 1)
  const fieldAreaM2 = Math.max(1, Math.round(resolvedHa * 10_000))

  // PFD C is the designator, D the area in m2, F the farm, G the crop type.
  const pfdBoundaryXml = Array.isArray(input.fieldBoundary) && input.fieldBoundary.length >= 3
    ? [
        `  <PFD A="PFD${input.fieldId}" C="${pfdName}" D="${fieldAreaM2}" F="FRM${input.farmId}" G="CTP1">`,
        `    <PLN A="1">`,
        `      <LSG A="1">`,
        closeRing(input.fieldBoundary)
          .map(([lon, lat]) => `        <PNT A="2" C="${lat.toFixed(7)}" D="${lon.toFixed(7)}" />`)
          .join('\n'),
        `      </LSG>`,
        // LSG A: 1 is a polygon's outer ring, 2 a hole in it.
        ...(input.excludedRings ?? []).flatMap(hole => [
          `      <LSG A="2">`,
          closeRing(hole)
            .map(([lon, lat]) => `        <PNT A="2" C="${lat.toFixed(7)}" D="${lon.toFixed(7)}" />`)
            .join('\n'),
          `      </LSG>`,
        ]),
        `    </PLN>`,
        `  </PFD>`,
      ].join('\n')
    : `  <PFD A="PFD${input.fieldId}" C="${pfdName}" D="${fieldAreaM2}" F="FRM${input.farmId}" G="CTP1" />`

  const taskDataXml = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<ISO11783_TaskFile VersionMajor="4" VersionMinor="2" ManagementSoftwareManufacturer="Open Farming" ManagementSoftwareVersion="1.0" DataTransferOrigin="1">`,
    `  <FRM A="FRM${input.farmId}" B="${frmName}" />`,
    `  <CTP A="CTP1" B="${cropName}" />`,
    `  <PDT A="PDT1" B="${pdtName}" />`,
    pfdBoundaryXml,
    // TSK D is the farm, E the partfield, G the status (1 planned), H the default zone,
    // I the zone while the position is lost and J the one outside the field. All three apply nothing.
    `  <TSK A="TSK${input.fieldId}" B="${tskDesignator}" D="FRM${input.farmId}" E="PFD${input.fieldId}" G="1" H="0" I="0" J="0">`,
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
      revision: input.revision,
      nitrogenFraction: fraction,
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
        coordinates: [closeRing(zone.polygon!).map(([x, y]) => [Number(x.toFixed(7)), Number(y.toFixed(7))])],
      },
    })),
  }

  let privateKeyPem = input.privateKeyPem?.trim() || pemFromEnv('OPENFARM_ISOXML_SIGNING_PRIVATE_KEY_PEM')
  let signingPublicKeyPem: string | undefined
  if (privateKeyPem) {
    try {
      signingPublicKeyPem = createPublicKey(createPrivateKey(privateKeyPem))
        .export({ type: 'spki', format: 'pem' })
        .toString()
    }
    catch {
      // The detail is for the operator's log; the farmer only learns that
      // signing is unavailable, not how the server is configured.
      log.error('[isoxml] the ISOXML signing key does not parse as a private key; prescriptions cannot be signed')
      return {
        ok: false,
        safety: {
          ...safety,
          allowed: false,
          violations: [...safety.violations, 'Prescription signing is unavailable right now.'],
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
