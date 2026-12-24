import { expect, it } from 'bun:test'
import { backToDetections, detectionListQuery, detectionListState } from '../../app/Support/detection-list'
import { runPrivateDatabaseFixture } from '../support/private-database'

it('reads a place on the findings page from an address, and writes the same place back', () => {
  const query = 'field=3&kind=weed&severity=high&open_page=2&resolved_before=90'
  expect(detectionListQuery(detectionListState(new URLSearchParams(query)))).toBe(query)
  expect(detectionListQuery(detectionListState(new URLSearchParams('field=-1&kind=A%20B&severity=worst&open_page=0&ok=added')))).toBe('')
  const form = (values: Record<string, unknown>) => ({ get: (key: string) => values[key] })
  expect(backToDetections(form({ list: query, then: '7' }), 'ok=treated')).toBe(`/dashboard/detections?ok=treated&${query}#detection-7-name`)
  expect(backToDetections(form({}), 'e=unknown')).toBe('/dashboard/detections?e=unknown')
})

it('findings are filtered, dealt with in place, and a failed read is never "nothing found"', async () => {
  await runPrivateDatabaseFixture('Detections list', 'tests/fixtures/detections-list.ts', 'detections-list')
}, 60_000)
