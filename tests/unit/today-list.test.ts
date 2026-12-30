import type { TodayFacts } from '../../app/Support/today'
import { describe, expect, it } from 'bun:test'
import { readFileSync } from 'node:fs'
import { sprayAnswer } from '../../app/Support/agronomy/spray-answer'
import { todayList } from '../../app/Support/today'
import { formatNumber } from '../../app/Support/translations'

const quiet: TodayFacts = { farmId: 7, alarms: 0, urgentProblems: 0, otherProblems: 0, movesToApprove: 0, frostExpected: false, boxesToSend: 0, needsField: false, needsFlight: false }
const busy: TodayFacts = { farmId: 7, alarms: 1, urgentProblems: 2, otherProblems: 3, movesToApprove: 1, frostExpected: true, boxesToSend: 4, needsField: true, needsFlight: true }

describe('what needs a farmer today', () => {
  it('is empty when nothing does', () => {
    expect(todayList(quiet)).toEqual([])
  })

  it('puts the most pressing first, with everything urgent before the rest', () => {
    const items = todayList(busy)
    expect(items.map(item => item.id)).toEqual(['alarms', 'urgent', 'moves', 'frost', 'field', 'flight', 'problems', 'boxes'])
    const firstCalm = items.findIndex(item => !item.urgent)
    expect(items.slice(firstCalm).some(item => item.urgent)).toBe(false)
  })

  it('counts what it is about and stays on the farm it was asked for', () => {
    const items = todayList(busy)
    expect(items.find(item => item.id === 'urgent')!.count).toBe(2)
    expect(items.find(item => item.id === 'boxes')!.count).toBe(4)
    for (const item of items)
      expect(new URL(item.href, 'https://example.test').searchParams.get('farm')).toBe('7')
  })

  it('leads to a part of the page that exists', () => {
    for (const item of todayList(busy)) {
      const { pathname, hash } = new URL(item.href, 'https://example.test')
      const view = readFileSync(`resources/views${pathname}.stx`, 'utf8')
      if (hash)
        expect(view, item.href).toContain(`id="${hash.slice(1)}"`)
    }
  })

  it('has a sentence for one and for many, and a button, in every language', () => {
    for (const locale of ['en', 'de', 'nl']) {
      const { items } = JSON.parse(readFileSync(`resources/translations/${locale}.json`, 'utf8')).today
      for (const { id } of todayList(busy)) {
        for (const text of ['one', 'other', 'do'])
          expect(items[id]?.[text], `${locale} ${id}.${text}`).toBeTruthy()
      }
    }
  })
})

describe('whether to spray', () => {
  const now = Date.UTC(2026, 5, 1, 8)
  const hour = 3_600_000
  const answer = (from: number, until: number) => sprayAnswer({ sprayWindows: [{ fromMs: now + from * hour, untilMs: now + until * hour }] as never }, now)

  it('tells now, later and not at all apart', () => {
    const answers = [answer(-1, 3), answer(5, 9), sprayAnswer({ sprayWindows: [] }, now)]
    expect(new Set(answers).size).toBe(3)
    for (const text of answers)
      expect(text).not.toMatch(/\{\w+\}/)
  })
})

describe('a temperature just below zero', () => {
  it('is not written as minus zero', () => {
    expect(formatNumber(-0.2, 'en', 0)).toBe('0')
    expect(formatNumber(-3, 'en', 0)).toBe('-3')
  })
})
