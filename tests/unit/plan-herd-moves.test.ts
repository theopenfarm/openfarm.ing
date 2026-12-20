import { test } from 'bun:test'
import { runPrivateDatabaseFixture } from '../support/private-database'

test('PlanHerdMoves plans one move per due mob, to distinct free blocks, across overlapping capability rows', async () => {
  await runPrivateDatabaseFixture('Plan herd moves', 'tests/fixtures/plan-herd-moves.ts', 'plan-herd-moves')
}, 240_000)
