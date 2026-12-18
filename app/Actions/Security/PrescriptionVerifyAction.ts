import { approvedPrescription } from '../../Support/agronomy/applications'
import { canonicalJson } from '../../Support/security/privacy'
import { Action } from '@stacksjs/actions'
import { rateLimit } from '@stacksjs/router'
import type { PrescriptionSafetyInput } from '../../Support/agronomy/prescriptions'
import { validateAgronomicSafetyClamps, validateCanTelemetryDiode } from '../../Support/agronomy/prescriptions'
import { farmIdsFor } from '../../Support/dashboard'
import { holdingId } from '../../Support/farmer-ownership'
import { isSameOriginRequest, sameOriginRejection } from '../../Support/sameOrigin'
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

    const ownedIds = await farmIdsFor(Number(farmer.id))
    if (ownedIds.length === 0)
      return Response.json({ ok: false, message: 'No holding found for this account.' }, { status: 403, headers: PRIVATE_JSON })

    const requestedFarmId = holdingId(request.get('farm_id')) ?? ownedIds[0]!
    if (!ownedIds.includes(requestedFarmId))
      return Response.json({ ok: false, message: 'Holding out of scope.' }, { status: 403, headers: PRIVATE_JSON })

    const rawZones = request.get('zones')
    if (!Array.isArray(rawZones) || !rawZones.length || rawZones.length > 200)
      return Response.json({ ok: false, message: 'Submit between 1 and 200 zones.' }, { status: 422, headers: PRIVATE_JSON })
    const fieldId = holdingId(request.get('field_id'))
    const mapId = holdingId(request.get('map_id'))
    if (!fieldId || !mapId)
      return Response.json({ ok: false, message: 'Select a field and approved map.' }, { status: 422, headers: PRIVATE_JSON })
    let approved
    try {
      approved = await approvedPrescription(requestedFarmId, fieldId, mapId)
    }
    catch (error) {
      return Response.json({ ok: false, message: error instanceof RangeError ? error.message : 'Map unavailable.' }, { status: error instanceof RangeError ? 422 : 503, headers: PRIVATE_JSON })
    }
    const zones = rawZones
    const rawHopper = request.get('hopper_payload_kg')
    const rawSeasonN = request.get('season_nitrogen_applied_kg_ha')
    const rawDelivery = request.get('delivery_mode')

    const input: PrescriptionSafetyInput = {
      farmId: requestedFarmId,
      fieldId,
      productKind: String(request.get('product_kind') ?? 'nitrogen_fertiliser') as PrescriptionSafetyInput['productKind'],
      productName: String(request.get('product_name') ?? 'Unnamed product').slice(0, 120),
      deliveryMode: (rawDelivery !== undefined && rawDelivery !== null && rawDelivery !== '' ? String(rawDelivery) : 'tractor_isobus') as PrescriptionSafetyInput['deliveryMode'],
      aerialSprayExemptionRef: request.get('aerial_spray_exemption_ref') ? String(request.get('aerial_spray_exemption_ref')) : null,
      hopperPayloadKg: rawHopper !== undefined && rawHopper !== null && rawHopper !== '' ? Number(rawHopper) : undefined,
      seasonNitrogenAppliedKgHa: rawSeasonN !== undefined && rawSeasonN !== null && rawSeasonN !== '' ? Number(rawSeasonN) : approved.prescription.seasonNitrogenAppliedKgHa,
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
    return Response.json(
      { ok: allowed, data: { safety, canDiode } },
      { status: allowed ? 200 : 422, headers: PRIVATE_JSON },
    )
  },
})
