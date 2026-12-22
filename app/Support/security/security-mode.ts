import type { SecurityMode } from './modes'
import { dispatch } from '@stacksjs/events'
import { isUniqueViolation } from '@stacksjs/orm'
import PerimeterZone from '../../Models/PerimeterZone'
import { isValidSecurityMode, resolveSecurityMode } from './modes'
import { computeZoneDigest } from './privacy'

/**
 * Set the mode on a holding's current zone and announce it. A query-builder
 * update skips the model observer, so `perimeterzone:updated` (the realtime
 * stream and signed webhooks) is dispatched here, with the mode it replaced.
 */
async function updateZoneMode(zone: any, farmId: number, mode: string, ruralWatchOptIn?: boolean): Promise<void> {
  const patch: Record<string, unknown> = { security_mode: mode, updated_at: new Date().toISOString() }
  if (typeof ruralWatchOptIn === 'boolean')
    patch.rural_watch_opt_in = ruralWatchOptIn
  await PerimeterZone.where('id', Number(zone.id)).where('farm_id', farmId).update(patch as any)
  const fresh = await PerimeterZone.where('id', Number(zone.id)).where('farm_id', farmId).first() as any
  if (!fresh)
    return
  const row = typeof fresh.toJSON === 'function' ? fresh.toJSON() : { ...fresh }
  const previous = zone.security_mode === undefined || zone.security_mode === null ? null : String(zone.security_mode)
  void Promise.resolve(dispatch('perimeterzone:updated', {
    ...row,
    previous_security_mode: previous,
    mode_changed: previous !== mode,
  })).catch(() => {})
}

/** The mode a holding is in now. Throws when it cannot be read: nobody should act on a guess. */
export async function currentSecurityMode(farmId: number): Promise<SecurityMode> {
  const zone = await PerimeterZone.where('farm_id', farmId).whereNull('superseded_by_id').orderBy('id', 'asc').first() as any
  return resolveSecurityMode(zone?.security_mode).id
}

export async function setSecurityMode(farmId: number, mode: string, ruralWatchOptIn?: boolean) {
  if (!isValidSecurityMode(mode))
    return { ok: false as const, status: 422, error: 'Unsupported security operating mode.' }

  const existing = await PerimeterZone.where('farm_id', farmId).whereNull('superseded_by_id').orderBy('id', 'asc').first() as any
  if (existing?.id) {
    await updateZoneMode(existing, farmId, mode, ruralWatchOptIn)
    return { ok: true as const, mode }
  }

  const defaultBoundary = [[0.08, 0.08], [0.92, 0.08], [0.92, 0.92], [0.08, 0.92]]
  const digest = computeZoneDigest({ propertyBoundary: defaultBoundary, privacyMasks: [], quietZones: [] })
  try {
    await PerimeterZone.create({
      farm_id: farmId,
      name: 'Holding perimeter',
      security_mode: mode,
      property_boundary: JSON.stringify(defaultBoundary),
      privacy_masks: '[]',
      quiet_zones: '[]',
      human_standoff_m: 30,
      human_standoff_agl_m: 35,
      retention_hours: 72,
      zone_digest_sha256: digest,
      rural_watch_opt_in: Boolean(ruralWatchOptIn),
    } as any)
  }
  catch (error) {
    // Only a zone created by a concurrent request (the one current zone per
    // holding is unique) is settled here, by setting the mode on that zone.
    // Any other failure is a failure, not a mode that was set.
    if (!isUniqueViolation(error))
      throw error
    const raced = await PerimeterZone.where('farm_id', farmId).whereNull('superseded_by_id').orderBy('id', 'asc').first() as any
    if (!raced?.id)
      throw error
    await updateZoneMode(raced, farmId, mode, ruralWatchOptIn)
  }

  return { ok: true as const, mode }
}
