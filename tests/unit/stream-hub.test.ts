import { describe, expect, it } from 'bun:test'
import { createHoldingSseResponse, HOLDING_SSE_RING_NS, holdingSseSubscriberCount, publishHoldingEvent } from '../../app/Support/realtime/stream-hub'
import { opsKvGet, opsKvSet, opsKvTransaction } from '../../app/Support/sqlite-kv'

async function readFrames(response: Response, count: number): Promise<string[]> {
  const reader = response.body!.getReader()
  const decoder = new TextDecoder()
  let text = ''
  const ids = () => [...text.matchAll(/^event: (.+)$/gm)].map(match => match[1]!)
  while (ids().length < count) {
    const chunk = await reader.read()
    if (chunk.done)
      break
    text += decoder.decode(chunk.value)
  }
  reader.releaseLock()
  return ids()
}

/** What another worker process does when it publishes: it only writes the shared ring. */
function publishFromAnotherWorker(farmId: number, event: string): void {
  opsKvTransaction(() => {
    const seq = (opsKvGet<number>('holding_sse_seq', String(farmId)) ?? 0) + 1
    opsKvSet('holding_sse_seq', String(farmId), seq, null)
    const ring = opsKvGet<unknown[]>(HOLDING_SSE_RING_NS, String(farmId)) ?? []
    opsKvSet(HOLDING_SSE_RING_NS, String(farmId), [...ring, { id: `${Date.now()}-${seq}`, farmId, event, data: {}, timestamp: new Date().toISOString() }], 86_400)
  })
}

describe('holding live stream', () => {
  it('delivers another worker\'s earlier event before this worker\'s own, never skipping it', async () => {
    const farmId = 96_101
    const ac = new AbortController()
    const response = createHoldingSseResponse(farmId, { userId: 1, signal: ac.signal })
    publishFromAnotherWorker(farmId, 'elsewhere.first')
    publishHoldingEvent(farmId, 'here.second', {})
    expect(await readFrames(response, 2)).toEqual(['elsewhere.first', 'here.second'])
    ac.abort()
  })

  it('caps one account\'s streams on a holding, so it cannot take every slot', () => {
    const farmId = 96_102
    const controllers: AbortController[] = []
    const open = (userId: number) => {
      const ac = new AbortController()
      controllers.push(ac)
      return createHoldingSseResponse(farmId, { userId, signal: ac.signal })
    }
    for (let i = 0; i < 5; i++)
      expect(open(1).status).toBe(200)
    expect(open(1).status).toBe(429)
    // A teammate on the same holding still gets in.
    expect(open(2).status).toBe(200)
    expect(holdingSseSubscriberCount(farmId)).toBe(6)
    for (const ac of controllers)
      ac.abort()
    expect(holdingSseSubscriberCount(farmId)).toBe(0)
  })
})
