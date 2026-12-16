import { Database } from 'bun:sqlite'
import { describe, expect, it } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import process from 'node:process'

describe('planning fields query compatibility', () => {
  it('listPlanningFields and planningFieldRevision work with bun-query-builder and exclude archived/deleted/foreign rows', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'openfarming-planning-fields-'))
    const sqlitePath = join(directory, 'planning-fields.sqlite')
    const cwd = resolve(import.meta.dir, '../..')

    const raw = new Database(sqlitePath)
    raw.exec(`
      CREATE TABLE farms (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        uuid TEXT,
        user_id INTEGER,
        name TEXT,
        deleted_at TEXT
      );
      CREATE TABLE fields (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        uuid TEXT,
        farm_id INTEGER,
        name TEXT,
        slug TEXT,
        crop TEXT,
        status TEXT,
        hectares REAL,
        latitude REAL,
        longitude REAL,
        boundary TEXT,
        updated_at TEXT,
        deleted_at TEXT
      );
      INSERT INTO farms (id, uuid, user_id, name, deleted_at) VALUES
        (1, 'farm-1', 10, 'Nordhof', NULL),
        (2, 'farm-2', 10, 'Deleted Farm', '2026-01-01T00:00:00.000Z'),
        (3, 'farm-3', 20, 'Other Farmer', NULL);
      INSERT INTO fields (id, uuid, farm_id, name, slug, crop, status, hectares, latitude, longitude, boundary, updated_at, deleted_at) VALUES
        (101, 'f-101', 1, 'Active Field', 'active-field', 'Wheat', 'active', 24.6, 51.5, 9.9, '[]', '2026-04-01T00:00:00.000Z', NULL),
        (102, 'f-102', 1, 'Null Status Field', 'null-field', 'Barley', NULL, 12.0, 51.5, 9.9, '[]', '2026-04-01T00:00:00.000Z', NULL),
        (103, 'f-103', 1, 'Archived Field', 'archived-field', 'Wheat', 'archived', 8.0, 51.5, 9.9, '[]', '2026-04-01T00:00:00.000Z', NULL),
        (104, 'f-104', 1, 'Deleted Field', 'deleted-field', 'Wheat', 'active', 5.0, 51.5, 9.9, '[]', '2026-04-01T00:00:00.000Z', '2026-04-02T00:00:00.000Z'),
        (105, 'f-105', 2, 'Orphaned Field', 'orphaned-field', 'Wheat', 'active', 9.0, 51.5, 9.9, '[]', '2026-04-01T00:00:00.000Z', NULL),
        (106, 'f-106', 3, 'Other Field', 'other-field', 'Corn', 'active', 15.0, 51.5, 9.9, '[]', '2026-04-01T00:00:00.000Z', NULL);
    `)
    raw.close()

    const script = `
      import { listPlanningFields, planningFieldRevision } from './app/Support/drone/planning-fields.ts';
      import { ensureSqlitePragmas } from './app/Support/sqlite-pragmas.ts';
      await ensureSqlitePragmas();
      const result = {
        fields10: await listPlanningFields(10),
        fields20: await listPlanningFields(20),
        activeRev: await planningFieldRevision(10, 1, 101),
        nullStatusRev: await planningFieldRevision(10, 1, 102),
        archivedRev: await planningFieldRevision(10, 1, 103),
        deletedFieldRev: await planningFieldRevision(10, 1, 104),
        deletedFarmRev: await planningFieldRevision(10, 2, 105),
        foreignRev: await planningFieldRevision(10, 3, 106),
      };
      console.log('RESULT_JSON:' + JSON.stringify(result));
    `

    const child = Bun.spawn([process.execPath, '--no-env-file', '-e', script], {
      cwd,
      env: { ...process.env, APP_ENV: 'test', NODE_ENV: 'test', DB_CONNECTION: 'sqlite', DB_DATABASE_PATH: sqlitePath },
      stdin: 'ignore',
      stdout: 'pipe',
      stderr: 'pipe',
      detached: process.platform !== 'win32',
    })

    const timer = setTimeout(() => {
      try {
        if (process.platform !== 'win32') process.kill(-child.pid, 'SIGKILL')
        else child.kill('SIGKILL')
      }
      catch {}
    }, 10_000)

    try {
      const [stdout, stderr, exitCode] = await Promise.all([
        new Response(child.stdout).text(),
        new Response(child.stderr).text(),
        child.exited,
      ])
      expect(exitCode, stderr).toBe(0)
      const marker = stdout.split('\n').find(line => line.startsWith('RESULT_JSON:'))
      expect(marker).toBeTruthy()
      const result = JSON.parse(marker!.slice('RESULT_JSON:'.length))

      expect(result.fields10.map((field: { fieldId: number }) => field.fieldId)).toEqual([101, 102])
      expect(result.fields20.map((field: { fieldId: number }) => field.fieldId)).toEqual([106])
      expect(result.activeRev).toBeTruthy()
      expect(result.nullStatusRev).toBeTruthy()
      expect(result.archivedRev).toBeNull()
      expect(result.deletedFieldRev).toBeNull()
      expect(result.deletedFarmRev).toBeNull()
      expect(result.foreignRev).toBeNull()
      expect(JSON.parse(result.activeRev)).toEqual([
        'farm-1', 'f-101', '2026-04-01T00:00:00.000Z', 'Active Field', 'active-field',
        'Wheat', 'active', 24.6, 51.5, 9.9, '[]',
      ])
    }
    finally {
      clearTimeout(timer)
      try {
        if (process.platform !== 'win32') process.kill(-child.pid, 'SIGKILL')
      }
      catch {}
      await rm(directory, { recursive: true, force: true })
    }
  }, 15_000)
})
