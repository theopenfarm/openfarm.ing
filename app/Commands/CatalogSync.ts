import type { CLI } from '@stacksjs/types'
import { randomUUID } from 'node:crypto'
import process from 'node:process'
import { log } from '@stacksjs/cli'
import { db, sqliteWriteOptions } from '@stacksjs/database'
import { bootAppListeners } from '@stacksjs/events'
import { ExitCode } from '@stacksjs/types'
import Detection from '../Models/Detection'
import Drone from '../Models/Drone'
import Farm from '../Models/Farm'
import Feature from '../Models/Feature'
import Field from '../Models/Field'
import Mission from '../Models/Mission'
import TreatmentMap from '../Models/TreatmentMap'
import UseCase from '../Models/UseCase'
import {
  DEMO_BOUNDARY,
  DEMO_FARM,
  DEMO_FIELD,
  demoDetections,
  demoTreatedHectares,
  demoZones,
} from '../Support/content/demo-field'
import { features } from '../Support/content/features'
import { useCases } from '../Support/content/use-cases'

/**
 * `buddy catalog:sync`, publish the catalog and the demonstration field.
 *
 * Writes everything the site and the public API serve:
 *
 *  1. The capability catalog and the use cases, from the content modules that
 *     are their source of truth.
 *  2. The demonstration field: one farm, one field, one weed-mapping flight,
 *     its detections and the prescription that came out of it.
 *
 * A command rather than a seeder on purpose. `buddy seed` walks models
 * carrying a `useSeeder` trait and fills them from the per-attribute
 * `factory` functions, which is exactly right for plausible RANDOM rows and
 * exactly wrong here: this is authored content, and the field is a fixed
 * dataset whose figures are quoted in the copy, so it has to come out
 * identical on every machine. Publishing it is a deploy step, not a seed.
 *
 * Re-running keeps the reserved demo identities and replaces their derived
 * observations. `preStart` runs this on every deploy.
 */
export default function (cli: CLI) {
  cli
    .command('catalog:sync', 'Publish the capability catalog and the demonstration field into the database')
    .action(async () => {
      try {
        await bootAppListeners({ base: process.cwd() })
        await syncCatalog()
        log.success(`Catalog synced: ${features.length} capabilities, ${useCases.length} use cases, and the demonstration field.`)
      }
      catch (error) {
        // `log` writes asynchronously; exiting without flushing loses the very
        // line that says what went wrong, which is how this failed silently.
        log.error(`Catalog sync failed: ${error instanceof Error ? error.message : String(error)}`)
        await log.flush()
        process.exit(ExitCode.FatalError)
      }

      await log.flush()
      process.exit(ExitCode.Success)
    })
}

async function syncCatalog(): Promise<void> {
  // Cross-check the two content modules before writing anything: a feature
  // listing a use case that no longer exists (or the reverse) produces dead
  // links in the mega menu, and that is much cheaper to catch here than in
  // a crawler.
  const featureSlugs = new Set(features.map(f => f.slug))
  const useCaseSlugs = new Set(useCases.map(u => u.slug))

  for (const feature of features) {
    for (const slug of feature.useCases) {
      if (!useCaseSlugs.has(slug))
        throw new Error(`Feature "${feature.slug}" references unknown use case "${slug}"`)
    }
  }

  for (const useCase of useCases) {
    for (const slug of useCase.features) {
      if (!featureSlugs.has(slug))
        throw new Error(`Use case "${useCase.slug}" references unknown feature "${slug}"`)
    }
  }

  /*
   * Only what this command owns is cleared.
   *
   * It used to truncate every table, which was fine when the database held
   * nothing but the catalog and the demonstration flight. It is not fine now
   * that farmers have accounts: the deploy runs this on every release, and a
   * truncate would take a customer's fields and flights with it. The catalog
   * tables are wholly derived from the content modules and can be replaced;
   * the reserved demonstration identities are kept. Their derived mission
   * observations are replaced, children first so nothing is orphaned.
   */

  /*
   * What `buddy imagery:attach` published outlives the rewrite.
   *
   * The demonstration flight is deleted and recreated below, so a stitch
   * attached to it would be dropped by the next deploy - and attaching one is
   * a publishing step somebody ran by hand against a file the deploy has
   * never seen, so nothing would put it back. The three orthomosaic columns
   * are therefore read off the outgoing flight and written onto the new one.
   *
   * Only the columns, not the file: the image itself lives under `public/`
   * or at a URL, and neither is this command's to manage.
   */
  let publishedImagery: Record<string, unknown> | null = null

  // Ownership checks and destructive publication execute atomically inside one transaction using `trx`
  // so no non-transactional global ORM write can deadlock SQLite or leave partial state on rollback.
  await (db as any).transaction(async (trx: any) => {
    const canUseTrx = Boolean(trx && typeof trx.deleteFrom === 'function' && typeof trx.insertInto === 'function' && typeof trx.selectFrom === 'function')
    const nowIso = new Date().toISOString()

    const demoFarm = canUseTrx
      ? await trx.selectFrom('farms').selectAll().where('slug', '=', DEMO_FARM.slug).executeTakeFirst()
      : await Farm.withTrashed().where('slug', DEMO_FARM.slug).first()
    const demoField = canUseTrx
      ? await trx.selectFrom('fields').selectAll().where('slug', '=', DEMO_FIELD.slug).executeTakeFirst()
      : await Field.withTrashed().where('slug', DEMO_FIELD.slug).first()
    const demoDrone = canUseTrx
      ? await trx.selectFrom('drones').selectAll().where('callsign', '=', 'OF-K12').executeTakeFirst()
      : await Drone.where('callsign', 'OF-K12').first()
    if (demoFarm && demoFarm.user_id != null)
      throw new Error('The reserved demonstration farm belongs to an account; refusing to overwrite it')
    for (const record of [demoField, demoDrone]) {
      if (record && (!demoFarm || Number(record.farm_id) !== Number(demoFarm.id)))
        throw new Error('A reserved demonstration identity belongs to another farm; refusing to overwrite it')
    }

    if (canUseTrx) {
      await trx.deleteFrom('use_cases').execute()
      await trx.deleteFrom('features').execute()
    }
    else {
      await UseCase.truncate()
      await Feature.truncate()
    }
    if (demoFarm?.id) {
      const farmId = Number(demoFarm.id)
      const missions = canUseTrx
        ? await trx.selectFrom('missions').selectAll().where('farm_id', '=', farmId).execute()
        : await Mission.where('farm_id', farmId).get()
      const missionIds = missions.map((row: any) => Number(row.id))

      const stitched = missions.find((row: any) => String(row.orthomosaic_url ?? '').length > 0)
      if (stitched) {
        publishedImagery = {
          orthomosaic_url: String(stitched.orthomosaic_url),
          orthomosaic_bounds: String(stitched.orthomosaic_bounds ?? ''),
          orthomosaic_resolution_cm: stitched.orthomosaic_resolution_cm != null ? Number(stitched.orthomosaic_resolution_cm) : null,
        }
      }

      if (missionIds.length > 0) {
        if (canUseTrx) {
          // Delete child tables referencing treatment_maps or missions first to preserve SQLite FK integrity.
          try {
            await trx.deleteFrom('confirmed_applications').where('farm_id', '=', farmId).execute()
          }
          catch {}
          try {
            await trx.deleteFrom('herd_moves').where('farm_id', '=', farmId).execute()
          }
          catch {}
          await trx.deleteFrom('treatment_maps').where('mission_id', 'in', missionIds).execute()
          await trx.deleteFrom('detections').where('mission_id', 'in', missionIds).execute()
        }
        else {
          await TreatmentMap.whereIn('mission_id', missionIds).delete()
          await Detection.whereIn('mission_id', missionIds).delete()
        }
      }

      if (canUseTrx)
        await trx.deleteFrom('missions').where('farm_id', '=', farmId).execute()
      else
        await Mission.where('farm_id', farmId).delete()
    }

    const featureRows = features.map(f => ({
      uuid: randomUUID(),
      slug: f.slug,
      name: f.name,
      category: f.category,
      tagline: f.tagline,
      summary: f.summary,
      problem: f.problem,
      steps: JSON.stringify(f.steps),
      sensors: JSON.stringify(f.sensors),
      outputs: JSON.stringify(f.outputs),
      readings: JSON.stringify(f.readings),
      cadence: f.cadence,
      use_case_slugs: JSON.stringify(f.useCases),
      sort_order: f.order,
      created_at: nowIso,
      updated_at: nowIso,
    }))
    if (canUseTrx) {
      if (featureRows.length > 0)
        await trx.insertInto('features').values(featureRows).execute()
    }
    else {
      await Feature.createMany(featureRows)
    }

    const useCaseRows = useCases.map(u => ({
      uuid: randomUUID(),
      slug: u.slug,
      name: u.name,
      segment: u.segment,
      tagline: u.tagline,
      summary: u.summary,
      challenge: u.challenge,
      approach: u.approach,
      season: JSON.stringify(u.season),
      feature_slugs: JSON.stringify(u.features),
      outcomes: JSON.stringify(u.outcomes),
      scale: u.scale,
      sort_order: u.order,
      created_at: nowIso,
      updated_at: nowIso,
    }))
    if (canUseTrx) {
      if (useCaseRows.length > 0)
        await trx.insertInto('use_cases').values(useCaseRows).execute()
    }
    else {
      await UseCase.createMany(useCaseRows)
    }

    // The demonstration field.
    const farmData = {
      name: DEMO_FARM.name,
      slug: DEMO_FARM.slug,
      region: DEMO_FARM.region,
      segment: DEMO_FARM.segment,
      hectares: DEMO_FARM.hectares,
    }
    let farm: any
    if (canUseTrx) {
      if (demoFarm) {
        farm = await trx.updateTable('farms')
          .set({ ...farmData, deleted_at: null, updated_at: nowIso })
          .where('id', '=', Number(demoFarm.id))
          .returningAll()
          .executeTakeFirst()
      }
      else {
        farm = await trx.insertInto('farms')
          .values({ uuid: randomUUID(), ...farmData, created_at: nowIso, updated_at: nowIso })
          .returningAll()
          .executeTakeFirst()
      }
    }
    else {
      if (demoFarm) {
        if (demoFarm.deleted_at != null)
          await Farm.restore(Number(demoFarm.id))
        await Farm.update(Number(demoFarm.id), farmData)
      }
      farm = demoFarm ? await Farm.find(Number(demoFarm.id)) : await Farm.create(farmData)
    }
    if (!farm)
      throw new Error('The demonstration farm could not be read after publication')

    const droneData = {
      callsign: 'OF-K12',
      model: 'Scout',
      payload: 'multispectral',
      status: 'docked',
      station: 'Lindenbach dock',
      battery_percent: 100,
      flight_hours: 412,
      farm_id: farm.id,
    } as const
    let drone: any
    if (canUseTrx) {
      if (demoDrone) {
        drone = await trx.updateTable('drones')
          .set({ ...droneData, updated_at: nowIso })
          .where('id', '=', Number(demoDrone.id))
          .returningAll()
          .executeTakeFirst()
      }
      else {
        drone = await trx.insertInto('drones')
          .values({ uuid: randomUUID(), ...droneData, created_at: nowIso, updated_at: nowIso })
          .returningAll()
          .executeTakeFirst()
      }
    }
    else {
      if (demoDrone)
        await Drone.update(Number(demoDrone.id), droneData)
      drone = demoDrone ? await Drone.find(Number(demoDrone.id)) : await Drone.create(droneData)
    }
    if (!drone)
      throw new Error('The demonstration aircraft could not be read after publication')

    const fieldData = {
      name: DEMO_FIELD.name,
      slug: DEMO_FIELD.slug,
      crop: DEMO_FIELD.crop,
      hectares: DEMO_FIELD.hectares,
      status: 'active',
      latitude: DEMO_FIELD.latitude,
      longitude: DEMO_FIELD.longitude,
      boundary: JSON.stringify(DEMO_BOUNDARY),
      farm_id: farm.id,
    } as const
    let field: any
    if (canUseTrx) {
      if (demoField) {
        field = await trx.updateTable('fields')
          .set({ ...fieldData, deleted_at: null, updated_at: nowIso })
          .where('id', '=', Number(demoField.id))
          .returningAll()
          .executeTakeFirst()
      }
      else {
        field = await trx.insertInto('fields')
          .values({ uuid: randomUUID(), ...fieldData, created_at: nowIso, updated_at: nowIso })
          .returningAll()
          .executeTakeFirst()
      }
    }
    else {
      if (demoField) {
        if (demoField.deleted_at != null)
          await Field.restore(Number(demoField.id))
        await Field.update(Number(demoField.id), fieldData)
      }
      field = demoField ? await Field.find(Number(demoField.id)) : await Field.create(fieldData)
    }
    if (!field)
      throw new Error('The demonstration field could not be read after publication')

    const detections = demoDetections()
    const zones = demoZones(detections)
    const treated = demoTreatedHectares(zones)

    const missionPayload = {
      purpose: 'targeted-weed-control',
      status: 'complete' as const,
      flown_at: '2026-04-18T06:40:00.000Z',
      hectares_covered: DEMO_FIELD.hectares,
      duration_minutes: 31,
      resolution_cm: 1,
      summary: `Weed map flown at 1 cm/px. ${detections.length} detections across ${zones.length} treatment zones.`,
      farm_id: farm.id,
      field_id: field.id,
      drone_id: drone.id,
      ...publishedImagery,
    }
    const mission = canUseTrx
      ? await trx.insertInto('missions')
          .values({ uuid: randomUUID(), ...missionPayload, created_at: nowIso, updated_at: nowIso })
          .returningAll()
          .executeTakeFirst()
      : await Mission.create(missionPayload)
    if (!mission)
      throw new Error('The demonstration mission could not be read after publication')

    const detectionRows = detections.map(d => ({
      uuid: randomUUID(),
      kind: d.kind,
      label: d.label,
      confidence: d.confidence,
      severity: d.severity,
      area_m2: d.area_m2,
      x: d.x,
      y: d.y,
      latitude: Number((DEMO_FIELD.latitude + (d.y - 0.5) * 0.0045).toFixed(6)),
      longitude: Number((DEMO_FIELD.longitude + (d.x - 0.5) * 0.0068).toFixed(6)),
      status: 'confirmed' as const,
      mission_id: mission.id,
      field_id: field.id,
      created_at: nowIso,
      updated_at: nowIso,
    }))
    if (canUseTrx) {
      for (let i = 0; i < detectionRows.length; i += 50) {
        await trx.insertInto('detections').values(detectionRows.slice(i, i + 50)).execute()
      }
    }
    else {
      await Detection.createMany(detectionRows)
    }

    const treatmentMapPayload = {
      product: 'Herbicide',
      zones: JSON.stringify(zones),
      treated_hectares: treated,
      field_hectares: DEMO_FIELD.hectares,
      rate_per_hectare: 140,
      format: 'isoxml' as const,
      status: 'applied' as const,
      notes: `${zones.length} zones on a 16 by 22 grid. Cells below 150 m² of mapped weed area are left untreated.`,
      mission_id: mission.id,
      field_id: field.id,
    }
    if (canUseTrx) {
      await trx.insertInto('treatment_maps')
        .values({ uuid: randomUUID(), ...treatmentMapPayload, created_at: nowIso, updated_at: nowIso })
        .execute()
    }
    else {
      await TreatmentMap.create(treatmentMapPayload)
    }
  }, sqliteWriteOptions())
}
