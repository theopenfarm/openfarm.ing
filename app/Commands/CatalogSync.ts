import type { CLI } from '@stacksjs/types'
import { randomUUID } from 'node:crypto'
import process from 'node:process'
import { log } from '@stacksjs/cli'
import { sqliteWriteOptions } from '@stacksjs/database'
import { bootAppListeners } from '@stacksjs/events'
import { ExitCode } from '@stacksjs/types'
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
import { fromFieldSpace } from '../Support/geospatial/parcel-import'
import { sampleGround } from '../Support/sample-flights'
import { inTransaction } from '../Support/transaction'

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
 *
 * `--dry-run` does the whole publication, ownership checks included, inside
 * the transaction and then rolls it back, so it fails exactly where a real run
 * would and changes nothing.
 */
export default function (cli: CLI) {
  cli
    .command('catalog:sync', 'Publish the capability catalog and the demonstration field into the database')
    .option('--dry-run', 'Run the whole publication, then roll it back', { default: false })
    .action(async (options?: { dryRun?: boolean }) => {
      try {
        await bootAppListeners({ base: process.cwd() })
        const published = await syncCatalog({ dryRun: options?.dryRun === true })
        const summary = `${published.features} capabilities, ${published.useCases} use cases, and the demonstration field (${published.detections} detections)`
        if (options?.dryRun)
          log.info(`Dry run: would publish ${summary}. Nothing was written.`)
        else
          log.success(`Catalog synced: ${summary}.`)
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

interface Published { features: number, useCases: number, detections: number }

/** Thrown at the end of a dry run so the transaction rolls back. */
class DryRunRollback extends Error {
  constructor(readonly published: Published) {
    super('catalog:sync dry run')
  }
}

async function syncCatalog({ dryRun }: { dryRun: boolean }): Promise<Published> {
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
   * the reserved demonstration identities are kept, and everything else on the
   * ownerless demonstration farm is replaced, children first so nothing is
   * orphaned.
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
  let published: Published | null = null

  // Ownership checks and the destructive publication run atomically, and only
  // through `trx`: a write through the global ORM here would sit outside the
  // transaction, survive a rollback, and could wait on SQLite's write lock.
  try {
    await inTransaction(async (trx) => {
      const nowIso = new Date().toISOString()

      const demoFarm = await trx.selectFrom('farms').selectAll().where('slug', '=', DEMO_FARM.slug).executeTakeFirst()
      const demoField = await trx.selectFrom('fields').selectAll().where('slug', '=', DEMO_FIELD.slug).executeTakeFirst()
      const demoDrone = await trx.selectFrom('drones').selectAll().where('callsign', '=', 'OF-K12').executeTakeFirst()
      if (demoFarm && demoFarm.user_id != null)
        throw new Error('The reserved demonstration farm belongs to an account; refusing to overwrite it')
      for (const record of [demoField, demoDrone]) {
        if (record && (!demoFarm || Number(record.farm_id) !== Number(demoFarm.id)))
          throw new Error('A reserved demonstration identity belongs to another farm; refusing to overwrite it')
      }

      await trx.deleteFrom('use_cases').execute()
      await trx.deleteFrom('features').execute()
      if (demoFarm?.id) {
        const farmId = Number(demoFarm.id)
        const missions = await trx.selectFrom('missions').selectAll().where('farm_id', '=', farmId).execute()
        const missionIds = missions.map((row: any) => Number(row.id))

        const stitched = missions.find((row: any) => String(row.orthomosaic_url ?? '').length > 0)
        if (stitched) {
          publishedImagery = {
            orthomosaic_url: String(stitched.orthomosaic_url),
            orthomosaic_bounds: String(stitched.orthomosaic_bounds ?? ''),
            orthomosaic_resolution_cm: stitched.orthomosaic_resolution_cm != null ? Number(stitched.orthomosaic_resolution_cm) : null,
          }
        }

        // The demonstration farm is this command's alone: it has no owner, so
        // nobody can add to it through the app, but `buddy seed` attaches its
        // random herds, sensors and fields to whichever farm it draws, this
        // one included. Everything on it apart from the farm, its field and
        // its drone (kept and rewritten below) is therefore cleared, children
        // first: every connection enforces foreign keys and these do not
        // cascade, so deleting a row something still points at is refused.
        const keptFieldId = demoField ? Number(demoField.id) : null
        const keptDroneId = demoDrone ? Number(demoDrone.id) : null
        const fieldIds = (await trx.selectFrom('fields').select('id').where('farm_id', '=', farmId).execute())
          .map((row: any) => Number(row.id))
        const evidenceIds = (await trx.selectFrom('survey_evidence').select('id').where('farm_id', '=', farmId).execute())
          .map((row: any) => Number(row.id))

        await trx.deleteFrom('confirmed_applications').where('farm_id', '=', farmId).execute()
        await trx.deleteFrom('herd_moves').where('farm_id', '=', farmId).execute()
        await trx.deleteFrom('herd_counts').where('farm_id', '=', farmId).execute()
        await trx.deleteFrom('herds').where('farm_id', '=', farmId).execute()
        await trx.deleteFrom('farm_capabilities').where('farm_id', '=', farmId).execute()
        await trx.deleteFrom('detection_photos').where('farm_id', '=', farmId).execute()
        // The aerial photo stays: it shows the ground, which does not change with the catalog.
        await trx.deleteFrom('flight_frames').where('farm_id', '=', farmId).execute()
        await trx.deleteFrom('flight_tracks').where('farm_id', '=', farmId).execute()
        if (missionIds.length > 0) {
          await trx.deleteFrom('treatment_maps').where('mission_id', 'in', missionIds).execute()
          await trx.deleteFrom('detections').where('mission_id', 'in', missionIds).execute()
        }
        if (fieldIds.length > 0) {
          await trx.deleteFrom('treatment_maps').where('field_id', 'in', fieldIds).execute()
          await trx.deleteFrom('detections').where('field_id', 'in', fieldIds).execute()
        }
        await trx.deleteFrom('missions').where('farm_id', '=', farmId).execute()
        if (evidenceIds.length > 0)
          await trx.deleteFrom('survey_evidence_files').where('evidence_id', 'in', evidenceIds).execute()
        await trx.deleteFrom('survey_evidence').where('farm_id', '=', farmId).execute()
        for (const table of ['security_incidents', 'security_sensors', 'perimeter_zones', 'security_permits', 'authorized_presences'])
          await trx.deleteFrom(table).where('farm_id', '=', farmId).execute()

        await trx.deleteFrom('field_seasons').where('farm_id', '=', farmId).execute()
        const strayFields = trx.deleteFrom('fields').where('farm_id', '=', farmId)
        await (keptFieldId == null ? strayFields : strayFields.where('id', '!=', keptFieldId)).execute()
        const strayDrones = trx.deleteFrom('drones').where('farm_id', '=', farmId)
        await (keptDroneId == null ? strayDrones : strayDrones.where('id', '!=', keptDroneId)).execute()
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
      if (featureRows.length > 0)
        await trx.insertInto('features').values(featureRows).execute()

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
      if (useCaseRows.length > 0)
        await trx.insertInto('use_cases').values(useCaseRows).execute()

      // The demonstration field.
      const farmData = {
        name: DEMO_FARM.name,
        slug: DEMO_FARM.slug,
        region: DEMO_FARM.region,
        segment: DEMO_FARM.segment,
        hectares: DEMO_FARM.hectares,
      }
      const farm: any = demoFarm
        ? await trx.updateTable('farms')
            .set({ ...farmData, deleted_at: null, updated_at: nowIso })
            .where('id', '=', Number(demoFarm.id))
            .returningAll()
            .executeTakeFirst()
        : await trx.insertInto('farms')
            .values({ uuid: randomUUID(), ...farmData, created_at: nowIso, updated_at: nowIso })
            .returningAll()
            .executeTakeFirst()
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
      const drone: any = demoDrone
        ? await trx.updateTable('drones')
            .set({ ...droneData, updated_at: nowIso })
            .where('id', '=', Number(demoDrone.id))
            .returningAll()
            .executeTakeFirst()
        : await trx.insertInto('drones')
            .values({ uuid: randomUUID(), ...droneData, created_at: nowIso, updated_at: nowIso })
            .returningAll()
            .executeTakeFirst()
      if (!drone)
        throw new Error('The demonstration aircraft could not be read after publication')

      const ground = sampleGround({ ...DEMO_FIELD, boundary: DEMO_BOUNDARY })
      if (!ground)
        throw new Error('The demonstration field could not be laid out')
      const fieldData = {
        name: DEMO_FIELD.name,
        slug: DEMO_FIELD.slug,
        crop: DEMO_FIELD.crop,
        hectares: DEMO_FIELD.hectares,
        status: 'active',
        latitude: DEMO_FIELD.latitude,
        longitude: DEMO_FIELD.longitude,
        boundary: JSON.stringify(DEMO_BOUNDARY),
        // The drawing laid on the ground at its real size, so it can be shown on the aerial photo.
        world_geometry: JSON.stringify({ ...ground, holes: [] }),
        farm_id: farm.id,
      } as const
      const field: any = demoField
        ? await trx.updateTable('fields')
            .set({ ...fieldData, deleted_at: null, updated_at: nowIso })
            .where('id', '=', Number(demoField.id))
            .returningAll()
            .executeTakeFirst()
        : await trx.insertInto('fields')
            .values({ uuid: randomUUID(), ...fieldData, created_at: nowIso, updated_at: nowIso })
            .returningAll()
            .executeTakeFirst()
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
      const mission = await trx.insertInto('missions')
        .values({ uuid: randomUUID(), ...missionPayload, created_at: nowIso, updated_at: nowIso })
        .returningAll()
        .executeTakeFirst()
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
        latitude: Number(fromFieldSpace([d.x, d.y], ground.bbox)[1].toFixed(6)),
        longitude: Number(fromFieldSpace([d.x, d.y], ground.bbox)[0].toFixed(6)),
        status: 'confirmed' as const,
        farm_id: farm.id,
        mission_id: mission.id,
        field_id: field.id,
        created_at: nowIso,
        updated_at: nowIso,
      }))
      for (let i = 0; i < detectionRows.length; i += 50)
        await trx.insertInto('detections').values(detectionRows.slice(i, i + 50)).execute()

      const treatmentMapPayload = {
        product: 'Herbicide',
        zones: JSON.stringify(zones),
        treated_hectares: treated,
        field_hectares: DEMO_FIELD.hectares,
        rate_per_hectare: 140,
        format: 'isoxml' as const,
        // Ready, not applied: an applied map needs the operator's recorded
        // application (confirmed_applications) behind it, and the spray
        // journal, holding report and digest refuse to export without one.
        // The demo farm has no real application to record.
        status: 'ready' as const,
        notes: `${zones.length} zones on a 16 by 22 grid. Cells below 150 m² of mapped weed area are left untreated.`,
        farm_id: farm.id,
        mission_id: mission.id,
        field_id: field.id,
      }
      await trx.insertInto('treatment_maps')
        .values({ uuid: randomUUID(), ...treatmentMapPayload, created_at: nowIso, updated_at: nowIso })
        .execute()

      published = { features: featureRows.length, useCases: useCaseRows.length, detections: detectionRows.length }
      if (dryRun)
        throw new DryRunRollback(published)
    }, sqliteWriteOptions())
  }
  catch (error) {
    if (error instanceof DryRunRollback)
      return error.published
    throw error
  }

  if (!published)
    throw new Error('The catalog transaction finished without publishing')
  return published
}
