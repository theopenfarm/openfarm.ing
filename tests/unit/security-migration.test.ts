import { expect, test } from 'bun:test'
import { Database } from 'bun:sqlite'
import { readFileSync, readdirSync } from 'node:fs'

function migration(number: number) {
  const names = readdirSync('database/migrations').filter(file => file.startsWith(String(number).padStart(10, '0') + '-'))
  if (names.length !== 1)
    throw new Error(`Expected exactly one migration ${number}`)
  return readFileSync('database/migrations/' + names[0], 'utf8')
}

function fixture() {
  const db = new Database(':memory:')
  db.exec('PRAGMA foreign_keys=ON')
  for (const number of [127, 160, 162])
    db.exec(migration(number))
  db.exec(`
    INSERT INTO farms(id, name, slug) VALUES (1,'A','a'),(2,'B','b'),(3,'C','c');
    INSERT INTO perimeter_zones(id,farm_id,name,property_boundary,privacy_masks,uuid,updated_at)
      VALUES (10,1,'Original','[[0,1]]','[]','z-1',NULL),
             (11,1,'Other','[[1,2]]','[1]','z-2','2026-02-01'),
             (20,2,'Original','[]','[]',NULL,NULL),
             (30,3,'Zone','[]','[]',NULL,NULL),(31,3,'Zone','[]','[]',NULL,NULL);
    INSERT INTO security_permits(id,farm_id,sora_permit_ref,sora_expires_at,control_room_webhook_url,uuid)
      VALUES (41,1,'Prior','2025-01-01','','p-1'),
             (42,1,'Future','2028-03-31','https://example.test/hook','p-2'),
             (43,1,'Another',NULL,'',NULL),(44,2,'Prior',NULL,'',NULL);
    CREATE TABLE inbound(zone_id INTEGER REFERENCES perimeter_zones(id), permit_id INTEGER REFERENCES security_permits(id));
    INSERT INTO inbound VALUES(11,42);
  `)
  return db
}

test('preserve every original security value, select the same current rows and enforce one per farm', () => {
  const db = fixture()
  try {
    const tables = ['perimeter_zones', 'security_permits']
    const snapshots = tables.map(table => ({ table, values: db.query(`SELECT * FROM ${table} ORDER BY id`).values() }))
    for (const n of [171, 182, 183, 184, 184])
      db.transaction(() => db.exec(migration(n)))()
    for (const [i, { table, values }] of snapshots.entries()) {
      const rows = db.query(`SELECT * FROM ${table} ORDER BY id`).values()
      expect(rows.map(row => row.slice(0, -1))).toEqual(values)
      expect(rows.map(row => row.at(-1))).toEqual(i === 0 ? [null, 10, null, null, 30] : [null, 41, 41, null])
      expect(() => db.exec(`UPDATE ${table} SET superseded_by_id=NULL WHERE farm_id=1`)).toThrow(/UNIQUE/)
      expect(() => db.exec(`UPDATE ${table} SET farm_id=1 WHERE farm_id=2`)).toThrow(/UNIQUE/)
    }
    expect(() => db.exec("INSERT INTO perimeter_zones(farm_id,name) VALUES(1,'dup')")).toThrow(/UNIQUE/)
    expect(() => db.exec('INSERT INTO security_permits(farm_id) VALUES(1)')).toThrow(/UNIQUE/)
    db.exec('INSERT INTO security_permits(farm_id) VALUES(3)')
    expect(db.query('PRAGMA foreign_key_check').all()).toEqual([])
    expect(db.query('PRAGMA integrity_check').values()).toEqual([['ok']])
  }
  finally {
    db.close()
  }
})

test('an interrupted second backfill leaves both original tables intact and can be retried', () => {
  const db = fixture()
  try {
    for (const n of [171, 182, 183])
      db.exec(migration(n))
    db.exec("CREATE TRIGGER interrupt BEFORE UPDATE ON security_permits BEGIN SELECT RAISE(ABORT,'injected failure'); END;")
    const apply = db.transaction(() => db.exec(migration(184)))
    expect(apply).toThrow(/injected failure/)
    expect(db.query('SELECT count(*),count(superseded_by_id) FROM perimeter_zones').values()).toEqual([[5, 0]])
    expect(db.query('SELECT count(*),count(superseded_by_id) FROM security_permits').values()).toEqual([[4, 0]])
    db.exec('DROP TRIGGER interrupt')
    apply()
    expect(db.query('SELECT count(*) FROM perimeter_zones WHERE superseded_by_id IS NULL').values()).toEqual([[3]])
  }
  finally {
    db.close()
  }
})

test('legacy conflicting work stops the index upgrade without removing an approval, mission or drive', () => {
  for (const table of ['farm_capabilities', 'missions', 'herd_moves']) {
    const db = new Database(':memory:')
    try {
      for (const n of [122, 124, 132, 148])
        db.exec(migration(n))
      const insert = {
        farm_capabilities: "INSERT INTO farm_capabilities(farm_id,feature_slug) VALUES(1,'scouting')",
        missions: "INSERT INTO missions(farm_id,field_id,purpose,status) VALUES(1,2,'scouting','scheduled')",
        herd_moves: "INSERT INTO herd_moves(farm_id,herd_id,from_field_id,to_field_id,status) VALUES(1,2,3,4,'planned')",
      }[table]!
      db.exec('PRAGMA foreign_keys=OFF')
      db.exec(insert)
      db.exec(insert)
      expect(() => db.transaction(() => db.exec(migration(156)))()).toThrow(/UNIQUE/)
      expect(db.query(`SELECT id FROM ${table} ORDER BY id`).values()).toEqual([[1], [2]])
    }
    finally {
      db.close()
    }
  }
})
