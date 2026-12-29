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

test('filters recurring unsolicited offers even with plausible farm details', () => {
  for (const message of [
    'Browse SellAccs for marketing kits. https://ads.example',
    'Submit openfarm.ing to the Google Search Index',
    'Read the news and earn $500 PER MONTH',
    'Our service sends messages through website contact forms.',
    'MEABCD123456MAQRST',
    'Lamborghini Aventador giveaway https://ads.example',
  ]) {
    const fields: Record<string, string> = { name: 'Alex', farm_name: 'Hof', hectares: '177', segment: 'winter-wheat', message }
    expect(enquirySpam(key => fields[key])).toBe(true)
  }
  expect(spamMessage('Unser Lamborghini-Traktor steht am Feld. https://maps.example/acker')).toBe(false)
  expect(spamMessage('Can I add our farm to your search index?')).toBe(false)
})

test('detects generated filler without rejecting long German agricultural terms', () => {
  expect(spamMessage('Lorem ipsum dolor sit amet')).toBe(true)
  expect(spamMessage('Egjnhdfhdfsdfhjk fkmdkdwdwkdwjj fkmfkengjkfmsdnfejfk')).toBe(true)
  expect(spamMessage('Unsere Landwirtschaftskammer plant eine Pflanzenschutzberatung im Herbst.')).toBe(false)
})
