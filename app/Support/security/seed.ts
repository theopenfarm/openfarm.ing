import AuthorizedPresence from '../../Models/AuthorizedPresence'
import PerimeterZone from '../../Models/PerimeterZone'
import SecurityPermit from '../../Models/SecurityPermit'
import SecuritySensor from '../../Models/SecuritySensor'
import { computeZoneDigest } from './privacy'

/**
 * Seeds a realistic, idempotent Farm & Property Security baseline for a
 * demonstration or newly onboarded holding so `/dashboard/security` opens with
 * live perimeter sensors, delivery passes, and compliance metadata.
 */
export async function seedSecurityBaselineForFarm(farmId: number, now = new Date()): Promise<{
  zoneCreated: boolean
  sensorsCreated: number
  passesCreated: number
  permitCreated: boolean
}> {
  let zoneCreated = false
  let sensorsCreated = 0
  let passesCreated = 0
  let permitCreated = false

  const existingZone = await PerimeterZone.where('farm_id', farmId).whereNull('superseded_by_id').first() as any
  if (!existingZone?.id) {
    const boundary = [[0.14, 0.16], [0.86, 0.16], [0.86, 0.84], [0.14, 0.84]]
    const masks = [
      { label: 'Public lane (masked)', kind: 'public_road', ring: [[0.03, 0.03], [0.97, 0.03], [0.97, 0.13], [0.03, 0.13]] },
      { label: 'East neighbour (masked)', kind: 'neighbour_house', ring: [[0.88, 0.56], [0.98, 0.56], [0.98, 0.84], [0.88, 0.84]] },
    ]
    const quietZones = [{ label: 'East neighbour', bearingDeg: 115, halfWidthDeg: 30, distanceM: 280 }]
    await PerimeterZone.create({
      farm_id: farmId,
      name: 'Main yard & outer paddocks',
      security_mode: 'night_armed',
      property_boundary: JSON.stringify(boundary),
      privacy_masks: JSON.stringify(masks),
      quiet_zones: JSON.stringify(quietZones),
      zone_digest_sha256: computeZoneDigest({ propertyBoundary: boundary, privacyMasks: masks, quietZones }),
      human_standoff_m: 30,
      human_standoff_agl_m: 35,
      retention_hours: 72,
      rural_watch_opt_in: true,
    } as any)
    zoneCreated = true
  }

  const existingSensors = await SecuritySensor.where('farm_id', farmId).get() as any[]
  if (existingSensors.length === 0) {
    const heartbeat = now.toISOString()
    const defaults = [
      { name: 'North yard gate contact', kind: 'gate_contact', zone_label: 'North yard gate', transport: 'lorawan', last_reading: 'closed', battery_percent: 96 },
      { name: 'Fuel bay ultrasonic monitor', kind: 'fuel_ultrasonic', zone_label: 'Diesel tank bay', transport: 'lte', last_reading: '4200 L (steady)', battery_percent: 100 },
      { name: 'South paddock fence energiser', kind: 'fence_energiser', zone_label: 'South pasture', transport: 'lorawan', last_reading: '6.8 kV', battery_percent: 94 },
      { name: 'Machinery shed RTK tamper tag', kind: 'rtk_tamper', zone_label: 'Machinery shed', transport: 'lorawan', last_reading: 'locked', battery_percent: 91 },
      { name: 'Hay barn radiometric thermal', kind: 'fire_thermal', zone_label: 'East hay barn', transport: 'ethernet', last_reading: '22 C', battery_percent: 100 },
      { name: 'Dock LiFePO4 UPS monitor', kind: 'ups_power', zone_label: 'Main dock', transport: 'ethernet', last_reading: 'mains AC (98%)', battery_percent: 98 },
      { name: 'Boz (Kangal HSH collar)', kind: 'guardian_collar', zone_label: 'Lambing paddock', transport: 'lorawan', last_reading: 'resting', battery_percent: 88 },
    ]
    for (const s of defaults) {
      await SecuritySensor.create({
        farm_id: farmId,
        ...s,
        status: 'online',
        ups_on_battery: false,
        last_heartbeat_at: heartbeat,
      } as any)
      sensorsCreated++
    }
  }

  const existingPasses = await AuthorizedPresence.where('farm_id', farmId).get() as any[]
  if (existingPasses.length === 0) {
    const nextYear = new Date(now.getTime() + 365 * 86_400_000).toISOString()
    await AuthorizedPresence.create({
      farm_id: farmId,
      label: 'Molkerei tanker (04:30-05:15)',
      kind: 'delivery_pass',
      identifier: 'DAIRY-PASS-0445',
      gate_scope: 'North yard gate',
      valid_from: now.toISOString(),
      valid_until: nextYear,
    } as any)
    await AuthorizedPresence.create({
      farm_id: farmId,
      label: 'Boz (Kangal Livestock Guardian)',
      kind: 'guardian_dog',
      identifier: 'HSH-KANGAL-01',
      gate_scope: 'All gates',
      valid_from: now.toISOString(),
      valid_until: nextYear,
    } as any)
    passesCreated = 2
  }

  const existingPermit = await SecurityPermit.where('farm_id', farmId).whereNull('superseded_by_id').first() as any
  if (!existingPermit?.id) {
    await SecurityPermit.create({
      farm_id: farmId,
      sora_permit_ref: 'DE-SORA-NIGHT-2026-OF1',
      sora_expires_at: new Date(now.getTime() + 180 * 86_400_000).toISOString(),
      night_strobe_verified: true,
      gdpr_signage_verified_at: now.toISOString(),
      dpia_completed_at: now.toISOString(),
      control_room_provider: 'VdS EN 50518 Regional NSL',
      auto_escalate_seconds: 180,
      protected_species_rules: JSON.stringify([{ species: 'wolf', strictlyProtected: true, writtenPermitGranted: false }]),
    } as any)
    permitCreated = true
  }

  return { zoneCreated, sensorsCreated, passesCreated, permitCreated }
}
