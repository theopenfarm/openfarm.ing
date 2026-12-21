import { describe, expect, it } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { watchedChanges } from '../../.github/scripts/fim-review'

describe('integrity-watched change review', () => {
  const baseline = { files: { 'config/security.ts': 'a', 'app/Gates.ts': 'b' } }

  it('names each watched file a change touches, and the baseline itself', () => {
    expect(watchedChanges(baseline, ['README.md', 'app/Gates.ts', 'config/fim-baseline.json', 'config/security.ts']))
      .toEqual(['config/security.ts', 'app/Gates.ts', 'config/fim-baseline.json'])
  })

  it('stays quiet about changes that touch nothing watched', () => {
    expect(watchedChanges(baseline, ['README.md', 'app/Gates.test.ts'])).toEqual([])
  })

  it('reads the committed baseline', () => {
    const committed = JSON.parse(readFileSync(join(import.meta.dir, '../../config/fim-baseline.json'), 'utf8')) as { files: Record<string, string> }
    expect(watchedChanges(committed, ['config/security.ts'])).toEqual(['config/security.ts'])
  })
})
