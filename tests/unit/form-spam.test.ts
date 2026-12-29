import { expect, test } from 'bun:test'
import { enquirySpam, publicFormSpam, spamMessage } from '../../app/Support/form-spam'

test('keeps real farm names, international names and a map link', () => {
  const real: Record<string, string> = { name: 'Müller', farm_name: 'Müller', message: 'Unser Feld https://maps.example.de/1' }
  expect(enquirySpam(key => real[key])).toBe(false)
  expect(spamMessage('Oogst < 2 ton')).toBe(false)
})

test('screens promotional links, hidden characters and metadata', () => {
  expect(spamMessage('SCAM SERVICE 24/7 https://spam.example')).toBe(true)
  expect(spamMessage('[url=https://spam.example]')).toBe(true)
  expect(publicFormSpam(key => key === 'source' ? 'ht\u200btps://spam.example' : '')).toBe(true)
})
