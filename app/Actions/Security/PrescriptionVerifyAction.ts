import { approvedPrescription } from '../../Support/agronomy/applications'
import { canonicalJson } from '../../Support/security/privacy'
import { Action } from '@stacksjs/actions'
import { rateLimit } from '@stacksjs/router'
import type { PrescriptionSafetyInput } from '../../Support/agronomy/prescriptions'
import { validateAgronomicSafetyClamps, validateCanTelemetryDiode } from '../../Support/agronomy/prescriptions'
import { holdingId } from '../../Support/farmer-ownership'
import { holdingsForAction, reachCovers } from '../../Support/holding-request'
import { isSameOriginRequest, sameOriginRejection } from '../../Support/sameOrigin'
import { recordHoldingAudit } from '../../Support/security/holding-audit'
import { userFromNativeRequest } from '../../Support/session'

const PRIVATE_JSON = { 'Cache-Control': 'private, no-store', 'Vary': 'Cookie, Authorization' }

/**
 * `POST /api/security/prescriptions/verify`
 *
 * Validates a tractor ISOXML or heavy-lift aerial prescription against hard
 * Düngeverordnung nitrogen ceilings, Pflanzenschutzgesetz waterway buffer
 * strips, sec. 18 aerial-spray prohibitions, and read-only CAN/ISOBUS diode rules.
 */
export default new Action({
  name: 'PrescriptionVerifyAction',
  description: 'Validate agronomic safety clamps and ISOBUS telemetry diode compliance',
  method: 'POST',

  async handle(request: RequestInstance) {
    if (!isSameOriginRequest(request as unknown as { headers?: Headers, url?: string }))
      return sameOriginRejection()

    await rateLimit('security-prescription-verify', 60).per('minute')

    const farmer = await userFromNativeRequest(request as unknown as { headers: Headers })
    if (!farmer?.id)
      return new Response(null, { status: 401, headers: PRIVATE_JSON })

    const access = await holdingsForAction(request, farmer, 'prescriptions:read')
    if (!access.ok)
      return Response.json({ ok: false, message: access.message }, { status: access.status, headers: PRIVATE_JSON })
    const farmId = access.reach[0]!.id

    const rawZones = request.get('zones')
    if (!Array.isArray(rawZones) || !rawZones.length || rawZones.length > 200)
      return Response.json({ ok: false, message: 'Submit between 1 and 200 zones.' }, { status: 422, headers: PRIVATE_JSON })
    const fieldId = holdingId(request.get('field_id'))
    const mapId = holdingId(request.get('map_id'))
    if (!fieldId || !mapId)
      return Response.json({ ok: false, message: 'Select a field and approved map.' }, { status: 422, headers: PRIVATE_JSON })
    if (!reachCovers(access.reach, farmId, fieldId))
      return Response.json({ ok: false, message: 'That field is outside your access.' }, { status: 403, headers: PRIVATE_JSON })
    let approved
    try {
      approved = await approvedPrescription(farmId, fieldId, mapId)
    }
    catch (error) {
      return Response.json({ ok: false, message: error instanceof RangeError ? error.message : 'Map unavailable.' }, { status: error instanceof RangeError ? 422 : 503, headers: PRIVATE_JSON })
    }
    const zones = rawZones
    const rawHopper = request.get('hopper_payload_kg')
    const rawSeasonN = request.get('season_nitrogen_applied_kg_ha')
    const rawDelivery = request.get('delivery_mode')

    const input: PrescriptionSafetyInput = {
      farmId,
      fieldId,
      productKind: String(request.get('product_kind') ?? 'nitrogen_fertiliser') as PrescriptionSafetyInput['productKind'],
      productName: String(request.get('product_name') ?? 'Unnamed product').slice(0, 120),
      deliveryMode: (rawDelivery !== undefined && rawDelivery !== null && rawDelivery !== '' ? String(rawDelivery) : 'tractor_isobus') as PrescriptionSafetyInput['deliveryMode'],
      aerialSprayExemptionRef: request.get('aerial_spray_exemption_ref') ? String(request.get('aerial_spray_exemption_ref')) : null,
      hopperPayloadKg: rawHopper !== undefined && rawHopper !== null && rawHopper !== '' ? Number(rawHopper) : undefined,
      seasonNitrogenAppliedKgHa: rawSeasonN !== undefined && rawSeasonN !== null && rawSeasonN !== '' ? Number(rawSeasonN) : approved.prescription.seasonNitrogenAppliedKgHa,
      // Decided at approval and part of the approved revision, so it is read from there and nowhere else.
      nitrogenRequirementKgHa: approved.prescription.nitrogenRequirementKgHa,
      zones: zones as PrescriptionSafetyInput['zones'],
    }

    const p = approved.prescription
    if (canonicalJson(input.zones) !== canonicalJson(p.zones) || input.productKind !== p.productKind
      || input.productName !== p.productName || input.deliveryMode !== p.deliveryMode
      || input.seasonNitrogenAppliedKgHa !== p.seasonNitrogenAppliedKgHa)
      return Response.json({ ok: false, message: 'Inputs differ from the approved revision.' }, { status: 422, headers: PRIVATE_JSON })
    const safety = validateAgronomicSafetyClamps(input)
    const canConfig = request.get('can_bus') as { busName?: string, txHardwareDisabled?: boolean, optoIsolated?: boolean, allowClass3Write?: boolean } | undefined
    const canDiode = canConfig
      ? validateCanTelemetryDiode({
          busName: String(canConfig.busName ?? 'ISOBUS-1'),
          txHardwareDisabled: canConfig.txHardwareDisabled === true,
          optoIsolated: canConfig.optoIsolated === true,
          allowClass3Write: canConfig.allowClass3Write !== false,
        })
      : null

    const allowed = safety.allowed && (!canDiode || canDiode.compliant)
    recordHoldingAudit(farmId, {
      actor: String(farmer.email ?? `user:${farmer.id}`),
      action: allowed ? 'agronomy.prescription.verified' : 'agronomy.prescription.refused',
      target: `field:${fieldId}:map:${mapId}`,
      outcome: allowed ? 'allow' : 'deny',
      metadata: {
        productKind: input.productKind,
        deliveryMode: input.deliveryMode,
        violationCount: safety.violations.length,
        canDiodeCompliant: canDiode ? canDiode.compliant : null,
      },
    })
    return Response.json(
      { ok: allowed, data: { safety, canDiode, notAssessed: canDiode ? [] : ['CAN/ISOBUS isolation: no can_bus was given, so nothing here says the machine\'s bus is read-only.'] } },
      { status: allowed ? 200 : 422, headers: PRIVATE_JSON },
    )
  },
})
