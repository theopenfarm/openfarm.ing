import { database } from '@stacksjs/config'
import { db } from '@stacksjs/database'
import { runWithIdempotency } from '../../app/Support/notifications/dispatcher'
import { recordWaterAbstraction } from '../../app/Support/agronomy/water-permit'

const path = process.env.DB_DATABASE_PATH!
if (!path.startsWith('/tmp/openfarm-audit.') || database.connections?.sqlite.database !== path)
  throw new Error('Wrong path')
const [key, mode] = process.argv.slice(2)
if (mode === 'draw') {
  const result = recordWaterAbstraction({ farmId: 44, seasonYear: 2026, permitId: 'W', addVolumeM3: 8, eventId: key! })
  console.log(result.allowed ? 'accepted' : 'refused')
}
else {
  const response = await runWithIdempotency({
    scope: 'test', key: key!, payload: { id: 1 },
    owner: { userId: 1 },
    execute: async () => {
      await db.transaction(async () => {
        await db.unsafe('UPDATE effects SET n = n + 1').execute()
      })
      if (mode === 'crash')
        process.exit(79)
      if (mode === 'failed')
        return Response.json({}, { status: 503 })
      await Bun.sleep(100)
      return Response.json({ id: 1 })
    },
  })
  console.log(response.status === 503 ? 'failed' : response.headers.get('X-Idempotent-Replayed') ? 'replay' : 'committed')
}
